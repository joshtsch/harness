import { describe, expect, it } from "vitest";
import { BitwardenVault, type BitwardenRunner } from "../src/custody-store-bitwarden.js";
import { custodyStoreOn, InMemoryVault, openCustodyStore, secureRecordItemName, type CustodyStore } from "../src/custody-store.js";
import { custodyNoteNames, serializeCustodyIdentity } from "../src/key-custody.js";

type Item = { name: string; notes: string };

/** Emulates the Bitwarden CLI over a list of secure notes, including its error texts. */
function fakeBitwardenCli(items: Item[]): BitwardenRunner {
  const stored = items.map((item, index) => ({ id: `id-${index}`, type: 2, ...item }));
  return async (args, input) => {
    if (args[0] === "get") {
      const matches = stored.filter((item) => item.name === args[2]);
      if (matches.length === 0) throw new Error("Bitwarden operation failed: Not found.");
      if (matches.length > 1) throw new Error(`Bitwarden operation failed: More than one result was found. ${matches.map((item) => item.id).join(" ")}`);
      return JSON.stringify(matches[0]);
    }
    if (args[0] === "create") {
      stored.push({ id: `id-${stored.length}`, ...JSON.parse(input!) });
      return "";
    }
    if (args[0] === "edit") {
      const index = stored.findIndex((item) => item.id === args[2]);
      stored[index] = JSON.parse(input!);
      return "";
    }
    if (args[0] === "list") return JSON.stringify(stored.filter((item) => item.name.includes(args[3]!)));
    throw new Error(`unexpected command ${args.join(" ")}`);
  };
}

const adapters: Array<[string, (items?: Item[]) => CustodyStore]> = [
  ["in-memory", (items = []) => custodyStoreOn(new InMemoryVault(items))],
  ["Bitwarden", (items = []) => custodyStoreOn(new BitwardenVault(fakeBitwardenCli(items), async () => "session"))],
];

const primary = { role: "primary" as const, recipient: "age1primary", identity: "AGE-SECRET-KEY-1PRIMARY" };
const recordNotes = (recordId: string, text: string) => JSON.stringify({ format_version: 1, record_id: recordId, ciphertext_base64: Buffer.from(text).toString("base64") });

describe.each(adapters)("custody store contract: %s adapter", (_name, open) => {
  it("returns undefined for a missing identity or record", async () => {
    const store = open();
    await expect(store.getIdentity("primary")).resolves.toBeUndefined();
    await expect(store.getRecord("coverage")).resolves.toBeUndefined();
  });

  it("round-trips identities and records", async () => {
    const store = open();
    await store.putIdentity(primary);
    await store.putRecord("coverage", Buffer.from("ciphertext"));
    await expect(store.getIdentity("primary")).resolves.toEqual(primary);
    await expect(store.getRecord("coverage")).resolves.toEqual(Buffer.from("ciphertext"));
  });

  it("refuses to overwrite without replace and overwrites with it", async () => {
    const store = open();
    await store.putIdentity(primary);
    await store.putRecord("coverage", Buffer.from("old"));
    const rotated = { ...primary, recipient: "age1rotated", identity: "AGE-SECRET-KEY-1ROTATED" };
    await expect(store.putIdentity(rotated)).rejects.toThrow("already exists");
    await expect(store.putRecord("coverage", Buffer.from("new"))).rejects.toThrow("already exists");
    await store.putIdentity(rotated, { replace: true });
    await store.putRecord("coverage", Buffer.from("new"), { replace: true });
    await expect(store.getIdentity("primary")).resolves.toEqual(rotated);
    await expect(store.getRecord("coverage")).resolves.toEqual(Buffer.from("new"));
  });

  it("creates a missing item when replace is set", async () => {
    const store = open();
    await store.putRecord("coverage", Buffer.from("new"), { replace: true });
    await expect(store.getRecord("coverage")).resolves.toEqual(Buffer.from("new"));
  });

  it("throws on a duplicate name without printing its contents", async () => {
    const notes = serializeCustodyIdentity(primary);
    const store = open([{ name: custodyNoteNames.primary, notes }, { name: custodyNoteNames.primary, notes }]);
    const error = await store.getIdentity("primary").catch((caught: Error) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(custodyNoteNames.primary);
    expect((error as Error).message).not.toContain("AGE-SECRET-KEY");
  });

  it("throws on a malformed item without printing its contents", async () => {
    const store = open([
      { name: custodyNoteNames.recovery, notes: "AGE-SECRET-KEY-1NOTJSON" },
      { name: secureRecordItemName("coverage"), notes: recordNotes("other", "ciphertext") },
    ]);
    const error = await store.getIdentity("recovery").catch((caught: Error) => caught);
    expect((error as Error).message).toBe("invalid recovery custody note");
    await expect(store.getRecord("coverage")).rejects.toThrow("invalid secure record coverage");
  });

  it("lists only valid harness record ids, sorted", async () => {
    const store = open([
      { name: secureRecordItemName("zeta"), notes: recordNotes("zeta", "z") },
      { name: "Personal note", notes: "" },
      { name: secureRecordItemName("not valid!"), notes: "" },
      { name: secureRecordItemName("alpha"), notes: recordNotes("alpha", "a") },
    ]);
    await expect(store.listRecords()).resolves.toEqual(["alpha", "zeta"]);
  });
});

describe("openCustodyStore", () => {
  it("defaults to Bitwarden and rejects an unknown provider", () => {
    const previous = process.env.HARNESS_CUSTODY_PROVIDER;
    delete process.env.HARNESS_CUSTODY_PROVIDER;
    try {
      expect(openCustodyStore()).toBeDefined();
      expect(() => openCustodyStore("vaultless")).toThrow("unknown HARNESS_CUSTODY_PROVIDER: vaultless");
      process.env.HARNESS_CUSTODY_PROVIDER = "vaultless";
      expect(() => openCustodyStore()).toThrow("unknown HARNESS_CUSTODY_PROVIDER");
    } finally {
      if (previous === undefined) delete process.env.HARNESS_CUSTODY_PROVIDER;
      else process.env.HARNESS_CUSTODY_PROVIDER = previous;
    }
  });
});
