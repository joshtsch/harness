import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { CustodyStore } from "./custody-store.js";
import { setupCustody, withGeneratedCustodyPair } from "./custody-setup.js";
import { withTemporaryIdentity } from "./identity-files.js";
import type { CustodyIdentity } from "./key-custody.js";
import { runRecoveryDrill } from "./recovery-drill.js";
import {
  decryptSecureRecord,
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
  if (!identity) throw new Error(`${role} custody note not found; run secure:custody -- setup first`);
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
  await encryptSecureRecord(root, recordId, inputPath, recipients);
  await store.putRecord(recordId, await readFile(secureRecordPath(root, recordId)));
}

/** Encrypts a plaintext file for both custody identities, verifies both decrypt it, then deletes the plaintext. */
export async function migrateCustodyRecord(store: CustodyStore, root: string, recordId: string, inputPath: string, configuredRecipients?: string[]): Promise<void> {
  const source = resolve(inputPath);
  if (!(await stat(source)).isFile()) throw new Error("plaintext migration source must be a file");
  const custody = await setupCustody(store);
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
