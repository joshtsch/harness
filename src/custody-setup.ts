import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { custodyNoteMissing, type CustodyStore } from "./custody-store.js";
import type { CustodyIdentity } from "./key-custody.js";
import { initializeAgeIdentity } from "./secure-setup.js";

export async function setupCustody(store: CustodyStore): Promise<{ created: boolean; primary: CustodyIdentity; recovery: CustodyIdentity }> {
  const existing = await readExisting(store);
  if (existing.primary && existing.recovery) {
    assertDistinct(existing.primary, existing.recovery);
    return { created: false, primary: existing.primary, recovery: existing.recovery };
  }
  if (existing.primary || existing.recovery) throw new Error("partial custody state; reconcile provider notes before setup");

  const directory = await mkdtemp(join(tmpdir(), "harness-custody-setup-"));
  try {
    const primary = await makeIdentity(join(directory, "primary.txt"), "primary");
    const recovery = await makeIdentity(join(directory, "recovery.txt"), "recovery");
    await store.putIdentity(primary);
    await store.putIdentity(recovery);
    const verified = await readExisting(store);
    if (!verified.primary || !verified.recovery
      || verified.primary.recipient !== primary.recipient
      || verified.primary.identity !== primary.identity
      || verified.recovery.recipient !== recovery.recipient
      || verified.recovery.identity !== recovery.identity) {
      throw new Error("custody note verification failed");
    }
    assertDistinct(verified.primary, verified.recovery);
    return { created: true, primary: verified.primary, recovery: verified.recovery };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Reads both existing custody notes without creating any; only `secure:custody -- setup` creates keys. */
export async function requireCustody(store: CustodyStore): Promise<{ primary: CustodyIdentity; recovery: CustodyIdentity }> {
  const existing = await readExisting(store);
  if (!existing.primary) throw custodyNoteMissing("primary");
  if (!existing.recovery) throw custodyNoteMissing("recovery");
  assertDistinct(existing.primary, existing.recovery);
  return { primary: existing.primary, recovery: existing.recovery };
}

function assertDistinct(primary: CustodyIdentity, recovery: CustodyIdentity): void {
  if (primary.recipient === recovery.recipient || primary.identity === recovery.identity) throw new Error("primary and recovery identities must be distinct");
}

export async function withGeneratedCustodyPair<T>(action: (primary: CustodyIdentity, recovery: CustodyIdentity) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), "harness-custody-rotation-"));
  try {
    return await action(await makeIdentity(join(directory, "primary.txt"), "primary"), await makeIdentity(join(directory, "recovery.txt"), "recovery"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function readExisting(store: CustodyStore): Promise<Partial<Record<"primary" | "recovery", CustodyIdentity>>> {
  return { primary: await store.getIdentity("primary"), recovery: await store.getIdentity("recovery") };
}

/** Stores an imported recovery identity; an existing recovery note is overwritten only with replace. */
export async function importRecoveryCustody(store: CustodyStore, recovered: CustodyIdentity, replace: boolean): Promise<void> {
  const exists = await store.getIdentity("recovery") !== undefined;
  if (exists && !replace) throw new Error("recovery custody note exists; pass --replace with --confirm-import");
  const primary = await store.getIdentity("primary");
  if (!primary) throw custodyNoteMissing("primary");
  assertDistinct(primary, recovered);
  await store.putIdentity(recovered, { replace: exists });
}

async function makeIdentity(path: string, role: "primary" | "recovery"): Promise<CustodyIdentity> {
  const generated = await initializeAgeIdentity(path, "/repo/harness");
  return { role, recipient: generated.recipient, identity: await readFile(generated.identityPath, "utf8") };
}
