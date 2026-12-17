import { describe, expect, it } from "vitest";
import { importRecoveryCustody, setupCustody } from "../src/custody-setup.js";
import { custodyStoreOn, InMemoryVault } from "../src/custody-store.js";
import type { CustodyIdentity } from "../src/key-custody.js";

const primary: CustodyIdentity = { role: "primary", recipient: "age1primary", identity: "secret-primary" };
const recovery: CustodyIdentity = { role: "recovery", recipient: "age1recovery", identity: "secret-recovery" };

async function storeWith(...identities: CustodyIdentity[]) {
  const store = custodyStoreOn(new InMemoryVault());
  for (const identity of identities) await store.putIdentity(identity);
  return store;
}

describe("custody setup", () => {
  it("creates both identities only when custody is empty", async () => {
    const store = await storeWith();
    const result = await setupCustody(store);
    expect(result.created).toBe(true);
    expect((await store.getIdentity("primary"))?.recipient).toBe(result.primary.recipient);
    expect((await store.getIdentity("recovery"))?.recipient).toBe(result.recovery.recipient);
  });

  it("returns existing identities unchanged", async () => {
    await expect(setupCustody(await storeWith(primary, recovery))).resolves.toEqual({ created: false, primary, recovery });
  });

  it("fails closed on partial custody state", async () => {
    await expect(setupCustody(await storeWith(primary))).rejects.toThrow("partial custody state");
  });

  it("fails closed when existing identities are not distinct", async () => {
    await expect(setupCustody(await storeWith(primary, { ...primary, role: "recovery" }))).rejects.toThrow("must be distinct");
  });
});

describe("recovery import", () => {
  it("creates the recovery custody note when none is stored", async () => {
    const store = await storeWith(primary);
    await importRecoveryCustody(store, recovery, false);
    await expect(store.getIdentity("recovery")).resolves.toEqual(recovery);
  });

  it("replaces an existing recovery note only with replace", async () => {
    const store = await storeWith(primary, recovery);
    const imported = { ...recovery, recipient: "age1imported", identity: "secret-imported" };
    await expect(importRecoveryCustody(store, imported, false)).rejects.toThrow("pass --replace");
    await importRecoveryCustody(store, imported, true);
    await expect(store.getIdentity("recovery")).resolves.toEqual(imported);
  });

  it("refuses a recovery identity that matches the primary", async () => {
    await expect(importRecoveryCustody(await storeWith(primary), { ...primary, role: "recovery" }, false)).rejects.toThrow("must be distinct");
  });

  it("requires a primary custody note", async () => {
    await expect(importRecoveryCustody(await storeWith(), recovery, false)).rejects.toThrow("primary custody note not found");
  });
});
