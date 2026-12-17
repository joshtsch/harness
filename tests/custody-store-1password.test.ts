import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { custodyNoteMissing, custodyStoreOn, InMemoryVault, openCustodyStore } from "../src/custody-store.js";
import { OnePasswordVault, ownerEnvironment } from "../src/custody-store-1password.js";
import { BitwardenVault, type BitwardenRunner } from "../src/custody-store-bitwarden.js";
import { setupCustody } from "../src/custody-setup.js";
import { copyCustodyStore, readCustodyRecord, writeCustodyRecord } from "../src/secure-record-custody.js";

// A fake op that logs argv, stdin and which OP_* variables it saw, and keeps its Private vault in items.json.
// Like the real op, it reads stdin only from a named pipe: a Node stdin pipe (a socket) is ignored.
const fakeOp = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const log = path.join(__dirname, "calls.jsonl"), vault = path.join(__dirname, "items.json");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const stdin = fs.fstatSync(0).isFIFO() ? fs.readFileSync(0, "utf8") : "";
const seen = Object.keys(process.env).filter((name) => name.startsWith("OP_")).sort();
fs.appendFileSync(log, JSON.stringify({ args, stdin, seen }) + "\\n");
if (process.env.FAKE_OP_REFUSE) { console.error("[ERROR] authorization prompt dismissed, please try again"); process.exit(1); }
const items = fs.existsSync(vault) ? JSON.parse(fs.readFileSync(vault, "utf8")) : [];
if (args[1] === "list") console.log(JSON.stringify(items.map(({ id, title }) => ({ id, title }))));
if (args[1] === "get") console.log(JSON.stringify(items.find((item) => item.id === args[2])));
if (args[1] === "create") {
  const template = stdin ? JSON.parse(stdin) : {};
  if (flag("--category") && template.category) { console.error("[ERROR] unable to process line 1: cannot provide the item category with both the JSON template and the \`--category\` flag - only specify the category in one location"); process.exit(1); }
  if (!flag("--category") && !template.category) { console.error("[ERROR] provide the item category with '--category' flag"); process.exit(1); }
  items.push({ title: "Untitled Secure Note", fields: [{ id: "notesPlain", purpose: "NOTES", value: "" }], ...template, id: "item-" + items.length });
  fs.writeFileSync(vault, JSON.stringify(items));
}
if (args[1] === "edit" && stdin) {
  items[items.findIndex((item) => item.id === args[2])] = JSON.parse(stdin);
  fs.writeFileSync(vault, JSON.stringify(items));
}
`;

let directory = "";
const savedEnvironment = { ...process.env };

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "custody-1password-"));
  writeFileSync(join(directory, "op"), fakeOp);
  chmodSync(join(directory, "op"), 0o755);
  process.env.PATH = `${directory}:${savedEnvironment.PATH}`;
  process.env.OP_SERVICE_ACCOUNT_TOKEN = "placeholder";
  process.env.OP_CONNECT_HOST = "placeholder";
  process.env.OP_SESSION_owner = "placeholder";
  process.env.OP_ACCOUNT = "owner";
});

afterEach(() => {
  process.env = { ...savedEnvironment };
  rmSync(directory, { recursive: true, force: true });
});

const calls = () => readFileSync(join(directory, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; stdin: string; seen: string[] });

describe("1Password adapter against the op CLI", () => {
  it("acts as the owner: drops service account, Connect and session variables and keeps OP_ACCOUNT", async () => {
    const store = custodyStoreOn(new OnePasswordVault());
    await expect(store.getRecord("coverage")).resolves.toBeUndefined();
    expect(calls()[0]).toMatchObject({ args: ["item", "list", "--vault", "Private", "--format", "json"], seen: ["OP_ACCOUNT"] });
  });

  it("passes item contents through a real pipe, never as an argument", async () => {
    const store = custodyStoreOn(new OnePasswordVault());
    await store.putRecord("coverage", Buffer.from("ciphertext"));
    const create = calls().find((call) => call.args[1] === "create")!;
    expect(create.args).toEqual(["item", "create", "--vault", "Private", "-"]);
    expect(create.args.join(" ")).not.toContain(Buffer.from("ciphertext").toString("base64"));
    expect(JSON.parse(create.stdin)).toMatchObject({ title: "Harness Secure Record: coverage", category: "SECURE_NOTE" });
    await expect(store.getRecord("coverage")).resolves.toEqual(Buffer.from("ciphertext"));
  });

  it("replaces an item through a real pipe", async () => {
    const store = custodyStoreOn(new OnePasswordVault());
    await store.putRecord("coverage", Buffer.from("old"));
    await store.putRecord("coverage", Buffer.from("new"), { replace: true });
    await expect(store.getRecord("coverage")).resolves.toEqual(Buffer.from("new"));
  });

  it("throws on a refused unlock", async () => {
    process.env.FAKE_OP_REFUSE = "1";
    await expect(custodyStoreOn(new OnePasswordVault()).getIdentity("primary")).rejects.toThrow("authorization prompt dismissed");
  });

  it("throws when op is not installed", async () => {
    process.env.PATH = directory.replace(/custody-1password-.*/, "missing-bin");
    await expect(custodyStoreOn(new OnePasswordVault()).getIdentity("primary")).rejects.toThrow("The 1Password CLI (op) is required");
  });

  it("is the default provider", async () => {
    delete process.env.HARNESS_CUSTODY_PROVIDER;
    await openCustodyStore().getIdentity("primary");
    expect(calls()[0]!.args[0]).toBe("item");
  });
});

describe("before migration", () => {
  it("names the migration command and the Bitwarden override", () => {
    expect(custodyNoteMissing("primary").message).toMatch(/pnpm secure:migrate-1password.*HARNESS_CUSTODY_PROVIDER=bitwarden/);
  });

  it("keeps other variables in the owner environment", () => {
    expect(ownerEnvironment({ HOME: "/home", OP_ACCOUNT: "owner", OP_SERVICE_ACCOUNT_TOKEN: "placeholder" })).toEqual({ HOME: "/home", OP_ACCOUNT: "owner" });
  });
});

// A fake bw over an in-memory list: exact lookups by name, prefix search for lists.
function fakeBitwarden(): BitwardenVault {
  const items: Array<{ id: string; name: string; notes: string }> = [];
  const run: BitwardenRunner = async (args, input) => {
    if (args[0] === "create") {
      const { name, notes } = JSON.parse(input!) as { name: string; notes: string };
      items.push({ id: `bw-${items.length}`, name, notes });
      return "";
    }
    if (args[0] === "get") {
      const item = items.find((candidate) => candidate.name === args[2]);
      if (!item) throw new Error("Bitwarden operation failed: Not found.");
      return JSON.stringify(item);
    }
    if (args[0] === "list") return JSON.stringify(items.filter((item) => item.name.startsWith(args[3]!)));
    throw new Error(`unexpected bw ${args.join(" ")}`);
  };
  return new BitwardenVault(run, async () => "session");
}

describe("migration from Bitwarden to an empty 1Password vault", () => {
  it("copies and verifies the custody notes and records, past untitled notes an earlier run left", async () => {
    const stray = Array.from({ length: 6 }, (_, index) => ({ id: `stray-${index}`, title: "Untitled Secure Note", fields: [{ id: "notesPlain", purpose: "NOTES", value: "" }] }));
    writeFileSync(join(directory, "items.json"), JSON.stringify(stray));
    const source = custodyStoreOn(fakeBitwarden());
    const custody = await setupCustody(source);
    const root = join(directory, "records");
    const input = join(directory, "input.md");
    const record = "---\naccess:\n  harness: true\n---\nrecord body\n";
    writeFileSync(input, record);
    await writeCustodyRecord(source, root, "coverage", input, [custody.primary.recipient, custody.recovery.recipient]);
    const target = custodyStoreOn(new OnePasswordVault());

    const report = await copyCustodyStore(source, target);

    expect(report).toEqual({ copied: ["primary custody note", "recovery custody note", "secure record coverage"], alreadyPresent: [], verified: ["coverage"] });
    await expect(target.getIdentity("recovery")).resolves.toEqual(custody.recovery);
    await expect(readCustodyRecord(target, root, "coverage", { type: "harness" })).resolves.toBe(record);
  });

  it("names the target store when a copied note cannot be read back", async () => {
    const source = custodyStoreOn(fakeBitwarden());
    await setupCustody(source);
    const target = { ...custodyStoreOn(new InMemoryVault()), getIdentity: async () => undefined };
    await expect(copyCustodyStore(source, target, { source: "Bitwarden (the source)", target: "1Password (the target)" }))
      .rejects.toThrow("verification failed: 1Password (the target) has no primary custody note after copying it");
  });
});
