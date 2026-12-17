import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { custodyNoteMissing, custodyStoreOn, openCustodyStore } from "../src/custody-store.js";
import { OnePasswordVault, ownerEnvironment } from "../src/custody-store-1password.js";

// A fake op that logs argv, stdin and which OP_* variables it saw; an empty Private vault, or a refused unlock.
const fakeOp = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const log = path.join(__dirname, "calls.jsonl");
const stdin = process.argv.includes("-") || process.argv[3] === "edit" ? fs.readFileSync(0, "utf8") : "";
const seen = Object.keys(process.env).filter((name) => name.startsWith("OP_")).sort();
fs.appendFileSync(log, JSON.stringify({ args: process.argv.slice(2), stdin, seen }) + "\\n");
if (process.argv[3] === "create" && !process.argv.includes("--category")) { console.error("[ERROR] provide the item category with '--category' flag"); process.exit(1); }
if (process.env.FAKE_OP_REFUSE) { console.error("[ERROR] authorization prompt dismissed, please try again"); process.exit(1); }
if (process.argv[3] === "list") console.log("[]");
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

  it("passes item contents on stdin, never as an argument", async () => {
    await custodyStoreOn(new OnePasswordVault()).putRecord("coverage", Buffer.from("ciphertext"));
    const create = calls().at(-1)!;
    expect(create.args).toEqual(["item", "create", "--category", "Secure Note", "--vault", "Private", "-"]);
    expect(create.args.join(" ")).not.toContain(Buffer.from("ciphertext").toString("base64"));
    expect(JSON.parse(create.stdin)).toMatchObject({ title: "Harness Secure Record: coverage", category: "SECURE_NOTE" });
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
