import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parseWorkloadReferences } from "../workload-secrets.js";

const script = resolve("scripts/secrets-init.ts");
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const fakeValue = "ops_fake_init_42";
let directory = "";

afterEach(() => rmSync(directory, { recursive: true, force: true }));

// A fake op backed by state.json: vaults, one service account, items per vault, and the owner's Private items.
const fakeOp = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const file = path.join(root, "state.json");
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(root, "calls.txt"), args.join(" ") + (process.env.OP_ACCOUNT ? " [account]" : "") + (process.env.OP_SERVICE_ACCOUNT_TOKEN ? " [token]" : "") + "\\n");
// Like the real op, stdin counts only from a named pipe; otherwise the item is created untitled and empty.
const stdin = () => fs.fstatSync(0).isFIFO() ? JSON.parse(fs.readFileSync(0, "utf8")) : { title: "Untitled Item", fields: [] };
const flag = (name) => args[args.indexOf(name) + 1];
const save = () => fs.writeFileSync(file, JSON.stringify(state));
const [noun, verb] = args;
if (noun === "vault" && verb === "list") {
  const names = process.env.OP_SERVICE_ACCOUNT_TOKEN === "${fakeValue}" ? [state.account.vault] : state.vaults;
  console.log(JSON.stringify(names.map((name) => ({ name }))));
} else if (noun === "vault" && verb === "create") { state.vaults.push(args[2]); save(); }
else if (noun === "service-account" && verb === "create") { state.account = { name: args[2], vault: flag("--vault").split(":")[0] }; save(); process.stdout.write("${fakeValue}\\n"); }
else if (noun === "item" && verb === "create") {
  const template = stdin();
  if (args.includes("--category") && template.category) { console.error("[ERROR] unable to process line 1: cannot provide the item category with both the JSON template and the \`--category\` flag - only specify the category in one location"); process.exit(1); }
  if (!args.includes("--category") && !template.category) { console.error("[ERROR] provide the item category with '--category' flag"); process.exit(1); }
  const item = { id: "id" + Math.random().toString(36).slice(2), ...template };
  if (args.includes("--vault")) (state.items[flag("--vault")] ??= []).push(item); else state.private.push(item);
  save();
} else if (noun === "item" && verb === "list") console.log(JSON.stringify((args.includes("--vault") ? state.items[flag("--vault")] ?? [] : state.private).map(({ id, title }) => ({ id, title }))));
else if (noun === "item" && verb === "get") console.log(JSON.stringify(state.items[flag("--vault")].find((item) => item.id === args[2])));
else if (noun === "item" && verb === "edit") {
  const item = state.items[flag("--vault")].find((entry) => entry.id === args[2]);
  for (const assignment of args.slice(5)) item.fields.push({ label: assignment.replace(/\\[password\\]=$/, ""), type: "CONCEALED", value: "" });
  save();
} else process.exit(9);
`;

function setup(references: string) {
  directory = mkdtempSync(join(tmpdir(), "secrets-init-"));
  const home = join(directory, "home");
  const checkout = join(directory, "checkout");
  mkdirSync(home);
  mkdirSync(join(directory, "bin"));
  mkdirSync(checkout);
  writeFileSync(join(directory, "projects.yml"), [
    "defaults:",
    "  default_branch: main",
    "  setup_script: scripts/setup.sh",
    "  issue_tracker:",
    "    type: github",
    "projects:",
    "  app:",
    "    remote: https://github.com/example/app.git",
    "    secret_references: .env.op",
  ].join("\n"));
  writeFileSync(join(checkout, ".env.op"), references);
  writeFileSync(join(directory, "state.json"), JSON.stringify({ vaults: ["Private"], account: null, items: {}, private: [] }));
  writeFileSync(join(directory, "bin", "op"), fakeOp);
  chmodSync(join(directory, "bin", "op"), 0o755);
  const run = () => spawnSync(process.execPath, ["--import", tsx, script, "app"], {
    cwd: directory,
    encoding: "utf8",
    env: { PATH: `${join(directory, "bin")}:${process.env.PATH}`, HOME: home, INIT_CWD: checkout, OP_SERVICE_ACCOUNT_TOKEN: "ops_x", OP_ACCOUNT: "family" },
  });
  const state = () => JSON.parse(readFileSync(join(directory, "state.json"), "utf8"));
  const calls = () => (existsSync(join(directory, "calls.txt")) ? readFileSync(join(directory, "calls.txt"), "utf8") : "");
  return { run, state, calls, checkout, tokenPath: join(home, ".config", "harness", "op", "app.token") };
}

describe("pnpm secrets:init", () => {
  it("creates the vault, read-only service account, token file, master copy and runtime fields on the first run", () => {
    const { run, state, calls, tokenPath } = setup("A=op://app/runtime/A\nB=op://app/runtime/B\n");
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(fakeValue);
    expect(calls()).not.toContain(fakeValue);
    expect(calls()).toContain("service-account create app-read --vault app:read_items --raw");
    // The inherited token is dropped: only the final scope check runs as the service account.
    expect(calls().split("\n").filter((line) => line.endsWith("[token]"))).toEqual(["vault list --format json [token]"]);
    // OP_ACCOUNT keeps choosing the owner's account for owner calls.
    expect(calls()).toContain("vault create app [account]\n");
    // The category comes only from the JSON: the real op refuses a create that also passes --category.
    expect(calls().split("\n").filter((line) => line.startsWith("item create"))).toEqual([
      "item create - [account]",
      "item create --vault app - [account]",
    ]);
    const after = state();
    expect(after.vaults).toContain("app");
    expect(after.items.app[0].title).toBe("runtime");
    expect(after.items.app[0].fields.map((field: { label: string }) => field.label)).toEqual(["A", "B"]);
    expect(after.private[0].fields[0].value).toBe(fakeValue);
    expect([after.private[0].category, after.items.app[0].category]).toEqual(["API_CREDENTIAL", "SECURE_NOTE"]);
    expect(readFileSync(tokenPath, "utf8").trim()).toBe(fakeValue);
    expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
    expect(result.stdout).toMatch(/created\s+vault app/);
    expect(result.stdout).toMatch(/checked\s+service account scope/);
  });

  it("skips what exists and adds only new fields on a rerun", () => {
    const { run, state, calls, checkout } = setup("A=op://app/runtime/A\n");
    expect(run().status).toBe(0);
    writeFileSync(join(checkout, ".env.op"), "A=op://app/runtime/A\nC=op://app/runtime/C\n");
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/skipped\s+vault app/);
    expect(result.stdout).toMatch(/skipped\s+service account app-read/);
    expect(result.stdout).toContain("added empty fields C");
    expect(calls().match(/service-account create/g)).toHaveLength(1);
    expect(state().items.app[0].fields.map((field: { label: string }) => field.label)).toEqual(["A", "C"]);
    // Two tsx start-ups; the default 5 s limit is too tight on a loaded machine.
  }, 20_000);

  it("still saves the master copy and says where the token is when the token file cannot be written", () => {
    const { run, state, tokenPath } = setup("A=op://app/runtime/A\n");
    mkdirSync(join(tokenPath, "..", ".."), { recursive: true });
    writeFileSync(join(tokenPath, ".."), "not a directory");
    const result = run();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('copy the token from the Private vault item "app-read service account token"');
    expect(result.stderr).not.toContain(fakeValue);
    expect(state().private[0].fields[0].value).toBe(fakeValue);
  });

  it("refuses references to more than one vault before calling op", () => {
    const { run, calls } = setup("A=op://app/runtime/A\nB=op://other/runtime/B\n");
    const result = run();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("exactly one vault");
    expect(calls()).toBe("");
  });
});

describe("parseWorkloadReferences", () => {
  it("requires each runtime field to be named after its variable", () => {
    directory = mkdtempSync(join(tmpdir(), "secrets-init-"));
    const path = join(directory, ".env.op");
    writeFileSync(path, "A=op://app/runtime/A\nB=op://app/runtime/OTHER\n");
    expect(() => parseWorkloadReferences(path)).toThrow("fix line 2");
    writeFileSync(path, "A=op://app/runtime/A\nB=op://app/item/B\n");
    expect(() => parseWorkloadReferences(path)).toThrow("must use NAME=op://<vault>/runtime/NAME; fix line 2");
    writeFileSync(path, "A=op://app/runtime/A\n\nB=op://app/runtime/B\n");
    expect(parseWorkloadReferences(path)).toEqual({ vault: "app", names: ["A", "B"] });
  });
});
