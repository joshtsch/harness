import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkReferencesFile, readWorkloadToken } from "../workload-secrets.js";

const script = resolve("scripts/secrets-run.ts");
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const token = "ops_fake42";
let directory = "";

afterEach(() => rmSync(directory, { recursive: true, force: true }));

// A fake op: records its arguments and whether it got the token, then exports each reference as "resolved" and runs the command.
function setup({ tokenMode = 0o600, references = "X=op://app/runtime/X\n" as string | null } = {}) {
  directory = mkdtempSync(join(tmpdir(), "secrets-run-"));
  const home = join(directory, "home");
  const checkout = join(directory, "checkout");
  mkdirSync(join(home, ".config", "harness", "op"), { recursive: true });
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
  if (tokenMode !== -1) {
    const tokenPath = join(home, ".config", "harness", "op", "app.token");
    writeFileSync(tokenPath, `${token}\n`);
    chmodSync(tokenPath, tokenMode);
  }
  if (references !== null) writeFileSync(join(checkout, ".env.op"), references);
  writeFileSync(join(directory, "bin", "op"), `#!/bin/sh
root="$(dirname "$0")/.."
echo "$*" >> "$root/calls.txt"
[ "$OP_SERVICE_ACCOUNT_TOKEN" = "${token}" ] && echo token-set >> "$root/calls.txt"
[ -n "$OP_CONNECT_HOST" ] && echo connect-set >> "$root/calls.txt"
if [ -n "$FAKE_OP_FAIL" ]; then echo "[ERROR] authentication failed" >&2; exit 3; fi
[ "$1" = run ] && [ "$2" = --env-file ] && [ "$4" = -- ] || exit 9
for name in $(cut -d= -f1 "$3"); do export "$name=resolved"; done
shift 4
exec "$@"
`);
  chmodSync(join(directory, "bin", "op"), 0o755);
  const options = (extraEnv: Record<string, string>) => ({
    cwd: directory,
    env: { PATH: `${join(directory, "bin")}:${process.env.PATH}`, HOME: home, INIT_CWD: checkout, ...extraEnv },
  });
  const run = (args: string[], extraEnv: Record<string, string> = {}) => spawnSync(process.execPath, ["--import", tsx, script, ...args], { ...options(extraEnv), encoding: "utf8" });
  const start = (args: string[]) => spawn(process.execPath, ["--import", tsx, script, ...args], options({}));
  const calls = () => {
    try {
      return readFileSync(join(directory, "calls.txt"), "utf8");
    } catch {
      return "";
    }
  };
  return { run, start, calls, home, checkout };
}

describe("pnpm secrets:run", () => {
  it("runs the command through op run with the project's references file and token, hiding the token from the command", () => {
    const { run, calls, checkout } = setup();
    const result = run(["app", "--", "node", "-e", "process.exit(process.env.X === 'resolved' && !process.env.OP_SERVICE_ACCOUNT_TOKEN ? 0 : 1)"], { OP_CONNECT_HOST: "http://localhost:8080" });
    expect(result.status).toBe(0);
    expect(calls()).toContain(`run --env-file ${join(checkout, ".env.op")} -- env -u OP_SERVICE_ACCOUNT_TOKEN -- node -e`);
    expect(calls()).toContain("token-set");
    expect(calls()).not.toContain("connect-set");
  });

  it("waits on its own SIGINT and forwards SIGTERM to the command", async () => {
    const { start, calls } = setup();
    const child = start(["app", "--", "sleep", "30"]);
    await vi.waitFor(() => expect(calls()).toContain("sleep 30"), { timeout: 10_000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    child.kill("SIGINT");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(child.exitCode).toBeNull();
    child.kill("SIGTERM");
    const status = await new Promise((resolve) => child.once("exit", resolve));
    expect(status).toBe(143);
  });

  it("passes the command's exit status through", () => {
    const { run } = setup();
    expect(run(["app", "--", "sh", "-c", "exit 7"]).status).toBe(7);
  });

  it("fails closed without a token file and runs nothing", () => {
    const { run, calls, home } = setup({ tokenMode: -1 });
    const result = run(["app", "--", "true"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(join(home, ".config", "harness", "op", "app.token"));
    expect(calls()).toBe("");
  });

  it("refuses a loosely permissioned token and says to chmod 600", () => {
    const { run, calls } = setup({ tokenMode: 0o644 });
    const result = run(["app", "--", "true"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("chmod 600");
    expect(result.stderr).not.toContain(token);
    expect(calls()).toBe("");
  });

  it("never prints the token when op fails", () => {
    const { run } = setup();
    const result = run(["app", "--", "true"], { FAKE_OP_FAIL: "1" });
    expect(result.status).toBe(3);
    expect(result.stdout + result.stderr).not.toContain(token);
  });

  it("refuses a missing references file or one holding values", () => {
    expect(setup({ references: null }).run(["app", "--", "true"]).stderr).toContain("No references file");
    const { run, calls } = setup({ references: "X=op://app/runtime/X\nY=plain-value\n" });
    const result = run(["app", "--", "true"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("line 2");
    expect(result.stderr).not.toContain("plain-value");
    expect(calls()).toBe("");
  });

  it("refuses unknown workloads and a missing command", () => {
    const { run } = setup();
    expect(run(["other", "--", "true"]).stderr).toContain("Unknown project other");
    expect(run(["app"]).stderr).toContain("Usage:");
  });
});

describe("workload secret checks", () => {
  it("refuses a token file inside the harness tree", () => {
    directory = mkdtempSync(join(tmpdir(), "secrets-run-"));
    const home = join(directory, "home");
    mkdirSync(join(home, ".config", "harness", "op"), { recursive: true });
    writeFileSync(join(home, ".config", "harness", "op", "app.token"), token, { mode: 0o600 });
    expect(() => readWorkloadToken("app", directory, home)).toThrow(/inside the harness tree/);
    mkdirSync(join(directory, "harness"));
    expect(readWorkloadToken("app", join(directory, "harness"), home)).toBe(token);
  });

  it("accepts references with spaces in item names and blank lines", () => {
    directory = mkdtempSync(join(tmpdir(), "secrets-run-"));
    const path = join(directory, ".env.op");
    writeFileSync(path, "A=op://app/runtime/A\n\nB_2=op://my vault/runtime/B_2\n");
    expect(() => checkReferencesFile(path)).not.toThrow();
    writeFileSync(path, "export A=op://app/runtime/A\n");
    expect(() => checkReferencesFile(path)).toThrow(/line 1/);
  });
});
