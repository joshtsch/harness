import { describe, expect, it } from "vitest";
import { OnePasswordVault, type OnePasswordRunner } from "../src/custody-store-1password.js";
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

/** Emulates the 1Password CLI over secure notes in the Private vault: item list, get, create and edit with JSON on stdin. */
function fakeOnePasswordCli(items: Item[]): OnePasswordRunner {
  const note = (value: string) => [{ id: "notesPlain", type: "STRING", purpose: "NOTES", label: "notesPlain", value }];
  const stored: Array<{ id: string; title: string; category: string; fields: ReturnType<typeof note> }> =
    items.map((item, index) => ({ id: `id-${index}`, title: item.name, category: "SECURE_NOTE", fields: note(item.notes) }));
  return async (args, input) => {
    expect(args).toContain("Private");
    const [noun, verb, target] = args;
    if (noun !== "item") throw new Error(`unexpected command ${args.join(" ")}`);
    if (verb === "list") return JSON.stringify(stored.map(({ id, title, category }) => ({ id, title, category })));
    if (verb === "get") {
      const item = stored.find((entry) => entry.id === target);
      if (!item) throw new Error(`1Password operation op item get failed: "${target}" isn't an item in the "Private" vault.`);
      return JSON.stringify(item);
    }
    if (verb === "create") {
      expect(args.at(-1)).toBe("-");
      const template = JSON.parse(input!);
      if (args.includes("--category") && template.category) throw new Error("1Password operation op item create failed: [ERROR] cannot provide the item category with both the JSON template and the `--category` flag");
      if (!args.includes("--category") && !template.category) throw new Error("1Password operation op item create failed: [ERROR] provide the item category with '--category' flag");
      stored.push({ id: `id-${stored.length}`, ...template });
      return "";
    }
    if (verb === "edit") {
      const index = stored.findIndex((entry) => entry.id === target);
      stored[index] = JSON.parse(input!);
      return "";
    }
    throw new Error(`unexpected command ${args.join(" ")}`);
  };
}

const adapters: Array<[string, (items?: Item[]) => CustodyStore]> = [
  ["in-memory", (items = []) => custodyStoreOn(new InMemoryVault(items))],
  ["Bitwarden", (items = []) => custodyStoreOn(new BitwardenVault(fakeBitwardenCli(items), async () => "session"))],
  ["1Password", (items = []) => custodyStoreOn(new OnePasswordVault(fakeOnePasswordCli(items)))],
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

describe("1Password adapter edge cases", () => {
  it("throws when an edit leaves the item unchanged", async () => {
    const notes = (value: string) => [{ id: "notesPlain", purpose: "NOTES", value }];
    const vault = new OnePasswordVault(async (args) => {
      if (args[1] === "list") return JSON.stringify([{ id: "id-0", title: secureRecordItemName("coverage") }]);
      if (args[1] === "get") return JSON.stringify({ id: "id-0", fields: notes(recordNotes("coverage", "old")) });
      return ""; // edit is a silent no-op
    });
    await expect(custodyStoreOn(vault).putRecord("coverage", Buffer.from("new"), { replace: true })).rejects.toThrow(`custody item not updated: ${secureRecordItemName("coverage")}`);
  });

  it("throws on a malformed item list entry instead of reading it as missing", async () => {
    const vault = new OnePasswordVault(async () => JSON.stringify([{ id: "id-0" }]));
    await expect(custodyStoreOn(vault).getRecord("coverage")).rejects.toThrow("invalid 1Password item list");
  });
});

describe("openCustodyStore", () => {
  it("defaults to 1Password, accepts the Bitwarden override and rejects an unknown provider", () => {
    const previous = process.env.HARNESS_CUSTODY_PROVIDER;
    delete process.env.HARNESS_CUSTODY_PROVIDER;
    try {
      expect(openCustodyStore()).toBeDefined();
      expect(openCustodyStore("bitwarden")).toBeDefined();
      expect(() => openCustodyStore("vaultless")).toThrow("unknown HARNESS_CUSTODY_PROVIDER: vaultless; expected one of 1password, bitwarden");
      process.env.HARNESS_CUSTODY_PROVIDER = "vaultless";
      expect(() => openCustodyStore()).toThrow("unknown HARNESS_CUSTODY_PROVIDER");
    } finally {
      if (previous === undefined) delete process.env.HARNESS_CUSTODY_PROVIDER;
      else process.env.HARNESS_CUSTODY_PROVIDER = previous;
    }
  });
});
