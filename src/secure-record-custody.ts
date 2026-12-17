import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { custodyNoteMissing, type CustodyStore } from "./custody-store.js";
import { requireCustody, withGeneratedCustodyPair } from "./custody-setup.js";
import { withTemporaryIdentity } from "./identity-files.js";
import type { CustodyIdentity } from "./key-custody.js";
import { runRecoveryDrill } from "./recovery-drill.js";
import {
  decryptSecureRecord,
  decryptSource,
  encryptSecureRecord,
  listSecureRecords,
  rotateSecureRecord,
  secureRecordPath,
  type SecureRecordActor,
} from "./secure-records.js";

/** Runs action with HARNESS_SECURE_AGE_IDENTITY, else with the primary custody identity in a temporary file. */
export async function withReadIdentity<T>(store: CustodyStore, action: (identityPath: string) => Promise<T>): Promise<T> {
  const configuredIdentity = process.env.HARNESS_SECURE_AGE_IDENTITY;
  if (configuredIdentity) return action(configuredIdentity);
  return withTemporaryIdentity(await requireIdentity(store, "primary"), action);
}

export async function requireIdentity(store: CustodyStore, role: CustodyIdentity["role"]): Promise<CustodyIdentity> {
  const identity = await store.getIdentity(role);
  if (!identity) throw custodyNoteMissing(role);
  return identity;
}

async function decryptStored(root: string, recordId: string, ciphertext: Buffer, identityPath: string, actor: SecureRecordActor): Promise<string> {
  const staging = await mkdtemp(join(root, ".custody-record-"));
  try {
    await writeFile(join(staging, `${recordId}.md.age`), ciphertext);
    return await decryptSecureRecord(staging, recordId, identityPath, actor, true);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** Lists the records the actor may read, from the store and the local compatibility mirror. */
export async function listCustodyRecords(store: CustodyStore, root: string, actor: SecureRecordActor): Promise<string[]> {
  return withReadIdentity(store, async (identityPath) => {
    const records = await listSecureRecords(root, identityPath, actor, true);
    for (const recordId of await store.listRecords()) {
      const ciphertext = await store.getRecord(recordId);
      if (!ciphertext) continue;
      await decryptStored(root, recordId, ciphertext, identityPath, actor);
      records.push(`${recordId}.md.age`);
    }
    return [...new Set(records)].sort();
  });
}

/** Reads a record from the store, falling back to the local compatibility mirror. */
export async function readCustodyRecord(store: CustodyStore, root: string, recordId: string, actor: SecureRecordActor): Promise<string> {
  return withReadIdentity(store, async (identityPath) => {
    const ciphertext = await store.getRecord(recordId);
    return ciphertext
      ? decryptStored(root, recordId, ciphertext, identityPath, actor)
      : decryptSecureRecord(root, recordId, identityPath, actor, true);
  });
}

export async function writeCustodyRecord(store: CustodyStore, root: string, recordId: string, inputPath: string, recipients: string[]): Promise<void> {
  // No record goes into a store without custody notes: before migration it would block the copy from Bitwarden.
  await requireIdentity(store, "primary");
  await encryptSecureRecord(root, recordId, inputPath, recipients);
  await store.putRecord(recordId, await readFile(secureRecordPath(root, recordId)));
}

/** Encrypts a plaintext file for both custody identities, verifies both decrypt it, then deletes the plaintext. */
export async function migrateCustodyRecord(store: CustodyStore, root: string, recordId: string, inputPath: string, configuredRecipients?: string[]): Promise<void> {
  const source = resolve(inputPath);
  if (!(await stat(source)).isFile()) throw new Error("plaintext migration source must be a file");
  const custody = await requireCustody(store);
  await runRecoveryDrill(custody.primary, custody.recovery);
  const recipients = configuredRecipients?.length ? configuredRecipients : [custody.primary.recipient, custody.recovery.recipient];
  if (recipients.length < 2) throw new Error("migration requires primary and recovery recipients");
  if (!recipients.includes(custody.primary.recipient) || !recipients.includes(custody.recovery.recipient)) {
    throw new Error("configured recipients do not match the custody identities");
  }
  const content = await readFile(source, "utf8");
  await withTemporaryIdentity(custody.primary, async (primaryPath) => {
    await withTemporaryIdentity(custody.recovery, async (recoveryPath) => {
      await writeCustodyRecord(store, root, recordId, source, recipients);
      const primaryContent = await decryptSecureRecord(root, recordId, primaryPath, { type: "harness" }, true);
      const recoveryContent = await decryptSecureRecord(root, recordId, recoveryPath, { type: "harness" }, true);
      if (primaryContent !== content || recoveryContent !== content) throw new Error("migration verification failed; plaintext was retained");
    });
  });
  await rm(source);
}

/** Staged rotation: re-encrypts the record for a new verified pair, stores it, then replaces both custody notes. */
export async function rotateCustodyRecord(store: CustodyStore, root: string, recordId: string): Promise<void> {
  const oldPrimary = await requireIdentity(store, "primary");
  await requireIdentity(store, "recovery");
  await withGeneratedCustodyPair(async (primary, recovery) => {
    await runRecoveryDrill(primary, recovery);
    await withTemporaryIdentity(oldPrimary, async (oldPath) => {
      await withTemporaryIdentity(primary, async (primaryPath) => {
        await withTemporaryIdentity(recovery, async (recoveryPath) => {
          await rotateSecureRecord(root, recordId, oldPath, [primary.recipient, recovery.recipient], [primaryPath, recoveryPath]);
          await store.putRecord(recordId, await readFile(secureRecordPath(root, recordId)), { replace: true });
        });
      });
    });
    await store.putIdentity(primary, { replace: true });
    await store.putIdentity(recovery, { replace: true });
  });
}

export type CustodyCopyReport = { copied: string[]; alreadyPresent: string[]; verified: string[] };

/**
 * Owner-run provider migration: copies both custody notes and every secure record (the configuration
 * backup included) from one store to another, then verifies each copy decrypts with both copied identities.
 * Never deletes from the source, and refuses an item the target already holds with other contents.
 */
/** Store names appear in every error, so the owner can tell whether the source or the target is missing an item. */
export async function copyCustodyStore(from: CustodyStore, to: CustodyStore, stores = { source: "the source store", target: "the target store" }): Promise<CustodyCopyReport> {
  const report: CustodyCopyReport = { copied: [], alreadyPresent: [], verified: [] };
  const copy = async <T>(label: string, source: T, existing: T | undefined, same: (a: T, b: T) => boolean, put: () => Promise<void>) => {
    if (existing === undefined) {
      await put();
      report.copied.push(label);
    } else if (same(existing, source)) report.alreadyPresent.push(label);
    else throw new Error(`${label} already exists in ${stores.target} with other contents; resolve it before migrating`);
  };
  const sourceIdentities = { primary: await from.getIdentity("primary"), recovery: await from.getIdentity("recovery") };
  for (const role of ["primary", "recovery"] as const) {
    const identity = sourceIdentities[role];
    if (!identity) throw new Error(`${stores.source} has no ${role} custody note; nothing to migrate until it does`);
    await copy(`${role} custody note`, identity, await to.getIdentity(role),
      (a, b) => a.recipient === b.recipient && a.identity === b.identity, () => to.putIdentity(identity));
  }
  const recordIds = await from.listRecords();
  for (const recordId of recordIds) {
    const ciphertext = await from.getRecord(recordId);
    if (!ciphertext) throw new Error(`secure record ${recordId} disappeared from ${stores.source}`);
    await copy(`secure record ${recordId}`, ciphertext, await to.getRecord(recordId), (a, b) => a.equals(b), () => to.putRecord(recordId, ciphertext));
  }
  const copied = async (role: CustodyIdentity["role"]) => {
    const identity = await to.getIdentity(role);
    if (!identity) throw new Error(`verification failed: ${stores.target} has no ${role} custody note after copying it`);
    return identity;
  };
  const primary = await copied("primary");
  const recovery = await copied("recovery");
  for (const copied of [primary, recovery]) {
    const source = sourceIdentities[copied.role]!;
    if (copied.recipient !== source.recipient || copied.identity !== source.identity) throw new Error(`verification failed: the ${copied.role} custody note differs in ${stores.target}`);
  }
  await withTemporaryIdentity(primary, async (primaryPath) => {
    await withTemporaryIdentity(recovery, async (recoveryPath) => {
      for (const recordId of recordIds) {
        const ciphertext = await to.getRecord(recordId);
        if (!ciphertext || !ciphertext.equals((await from.getRecord(recordId))!)) throw new Error(`verification failed: secure record ${recordId} differs in ${stores.target}`);
        // Compared in memory only; the plaintext is never printed or written outside the staging directory.
        if (await decryptCiphertext(recordId, ciphertext, primaryPath) !== await decryptCiphertext(recordId, ciphertext, recoveryPath)) {
          throw new Error(`verification failed: secure record ${recordId} decrypts differently with the two identities`);
        }
        report.verified.push(recordId);
      }
    });
  });
  return report;
}

async function decryptCiphertext(recordId: string, ciphertext: Buffer, identityPath: string): Promise<string> {
  const staging = await mkdtemp(join(tmpdir(), "harness-custody-verify-"));
  try {
    await writeFile(secureRecordPath(staging, recordId), ciphertext, { mode: 0o600 });
    return await decryptSource(staging, recordId, identityPath);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
