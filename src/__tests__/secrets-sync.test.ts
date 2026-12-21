import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadProjectsConfig } from "../project-config.js";

const script = resolve("scripts/secrets-sync.ts");
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
// What the fake op resolves each reference to: plain markers, so the sensitive-content check stays quiet.
const values = { ALPHA: "alpha-resolved", BETA: "beta line one\nbeta line two" };
const ownerMark = "owner-marker";
const vaultMark = "vault-owner-marker";
let directory = "";
let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
  rmSync(directory, { recursive: true, force: true });
});

const fakeCli = `#!/bin/sh
root="$(dirname "$0")/.."
echo "$(basename "$0") $*" >> "$root/calls.txt"
[ -n "$ALPHA$BETA" ] && echo "synced-name-in-env" >> "$root/calls.txt"
n=$(ls "$root" | grep -c "^stdin.$(basename "$0")\\.")
cat > "$root/stdin.$(basename "$0").$n.txt"
exit 0
`;

function setup(secretSync: string[]) {
  directory = mkdtempSync(join(tmpdir(), "secrets-sync-"));
  const home = join(directory, "home");
  const checkout = join(directory, "checkout");
  const bin = join(directory, "bin");
  mkdirSync(join(home, ".config", "harness", "op"), { recursive: true });
  mkdirSync(bin);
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
    "    hcp_workspace: app-ws",
    "    hcp_organization: example-org",
    "    secret_references: .env.op",
  ].join("\n"));
  // secret_sync is installation-specific, so it lives only in the local overlay.
  if (secretSync.length) writeFileSync(join(directory, "projects.local.yml"), ["projects:", "  app:", "    secret_sync:", ...secretSync.map((line) => `      ${line}`)].join("\n"));
  const tokenPath = join(home, ".config", "harness", "op", "app.token");
  writeFileSync(tokenPath, "ops_fake42\n");
  chmodSync(tokenPath, 0o600);
  writeFileSync(join(checkout, ".env.op"), "ALPHA=op://app/runtime/ALPHA\n\nBETA=op://app/runtime/BETA\n");
  // A fake op that resolves the references into the child's environment.
  writeFileSync(join(bin, "op"), `#!/bin/sh
root="$(dirname "$0")/.."
echo "op $*" >> "$root/calls.txt"
if [ "$1" = read ]; then
  [ -n "$OP_SERVICE_ACCOUNT_TOKEN$OP_CONNECT_HOST" ] && echo "read-not-as-owner" >> "$root/calls.txt"
  echo "read-account $OP_ACCOUNT" >> "$root/calls.txt"
  [ -n "$FAKE_OP_NO_ITEM" ] && { echo "[ERROR] could not read secret" >&2; exit 1; }
  echo '${vaultMark}'
  exit 0
fi
[ "$1" = run ] || exit 9
shift
[ "$1" = --no-masking ] && shift
[ "$1" = --env-file ] && [ "$3" = -- ] || exit 9
export ALPHA='${values.ALPHA}'
export BETA='${values.BETA}'
export TF_CLOUD_ORGANIZATION=workload-org
[ -n "$FAKE_OP_WORKLOAD_PATH" ] && export PATH="$FAKE_OP_WORKLOAD_PATH"
if [ -n "$FAKE_OP_RESOLUTION_FAILURE" ]; then
  printf '%s' "$ALPHA"
  printf '%s' "$BETA" >&2
  exit 1
fi
shift 3
exec "$@"
`);
  for (const cli of ["op", "wrangler", "vercel", "gh"]) {
    if (cli !== "op") writeFileSync(join(bin, cli), fakeCli);
    chmodSync(join(bin, cli), 0o755);
  }
  const run = (args: string[], extraEnv: Record<string, string> = {}) =>
    new Promise<{ status: number | null; output: string }>((done) => {
      const child = spawn(process.execPath, ["--import", tsx, script, ...args], {
        cwd: directory,
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, INIT_CWD: checkout, ...extraEnv },
      });
      let output = "";
      child.stdout.on("data", (chunk) => (output += chunk));
      child.stderr.on("data", (chunk) => (output += chunk));
      child.once("exit", (status) => done({ status, output }));
    });
  const read = (name: string) => {
    try {
      return readFileSync(join(directory, name), "utf8");
    } catch {
      return "";
    }
  };
  const stdins = (cli: string) =>
    readdirSync(directory).filter((name) => name.startsWith(`stdin.${cli}.`)).sort().map((name) => read(name));
  return { run, calls: () => read("calls.txt"), stdins };
}

function expectNoValues(text: string) {
  for (const value of [values.ALPHA, "beta line"]) expect(text).not.toContain(value);
}

describe("pnpm secrets:sync", () => {
  it("dry run lists names and the target without calling op", async () => {
    const { run, calls } = setup(["workers: { worker: app-worker }"]);
    const result = await run(["app", "--to", "workers", "--dry-run"]);
    expect(result.status).toBe(0);
    expect(result.output).toContain("Cloudflare Worker secrets (worker app-worker)");
    expect(result.output).toMatch(/ALPHA[\s\S]*BETA/);
    expectNoValues(result.output);
    expect(calls()).toBe("");
  });

  it("writes Worker secrets as JSON on wrangler's stdin, never in argv or output", async () => {
    const { run, calls, stdins } = setup(["workers: { worker: app-worker, env: production }"]);
    const result = await run(["app", "--to", "workers"]);
    expect(result.status).toBe(0);
    expect(calls()).toContain("wrangler secret bulk --name app-worker --env production\n");
    expect(calls()).not.toContain("synced-name-in-env");
    expectNoValues(calls() + result.output);
    expect(stdins("wrangler").map((input) => JSON.parse(input))).toEqual([values]);
  });

  it("adds each Vercel variable with its value on stdin", async () => {
    const { run, calls, stdins } = setup(["vercel: { environment: production }"]);
    const result = await run(["app", "--to", "vercel"]);
    expect(result.status).toBe(0);
    expect(calls()).toContain("vercel env add ALPHA production --force --yes\nvercel env add BETA production --force --yes\n");
    expectNoValues(calls() + result.output);
    expect(stdins("vercel")).toEqual([values.ALPHA, values.BETA]);
  });

  it("sets each GitHub secret with its value on stdin", async () => {
    const { run, calls, stdins } = setup(["github: { repo: example/app }"]);
    const result = await run(["app", "--to", "github"]);
    expect(result.status).toBe(0);
    expect(calls()).toContain("gh secret set ALPHA --repo example/app\ngh secret set BETA --repo example/app\n");
    expect(calls()).not.toContain("synced-name-in-env");
    expectNoValues(calls() + result.output);
    expect(stdins("gh")).toEqual([values.ALPHA, values.BETA]);
  });

  async function startHcp() {
    const requests: Array<{ method: string; url: string; auth: string; body: any }> = [];
    server = createServer(async (request: IncomingMessage, response) => {
      let text = "";
      for await (const chunk of request) text += chunk;
      requests.push({ method: request.method!, url: request.url!, auth: request.headers.authorization ?? "", body: text ? JSON.parse(text) : undefined });
      const data = request.url!.endsWith("/workspaces/app-ws")
        ? { id: "ws-1" }
        : request.method === "GET"
          ? [{ id: "var-1", attributes: { key: "ALPHA", category: "env" } }, { id: "var-2", attributes: { key: "BETA", category: "terraform" } }]
          : {};
      response.writeHead(200, { "content-type": "application/vnd.api+json" }).end(JSON.stringify({ data }));
    });
    await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
    return { requests, address: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  }

  it("upserts sensitive HCP variables with the Private vault token even when TFE_TOKEN is exported", async () => {
    const { run, calls } = setup(["hcp: {}"]);
    const { requests, address } = await startHcp();
    const result = await run(["app", "--to", "hcp"], { TFE_TOKEN: ownerMark, TFE_ADDRESS: address });
    expect(result.status).toBe(0);
    expectNoValues(result.output);
    expect(calls()).toContain("op read op://Private/HCP Terraform/credential\n");
    expect(calls() + result.output).not.toContain(ownerMark);
    expect(calls() + result.output).not.toContain(vaultMark);
    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
      "GET /api/v2/organizations/example-org/workspaces/app-ws",
      "GET /api/v2/workspaces/ws-1/vars",
      "PATCH /api/v2/workspaces/ws-1/vars/var-1",
      "POST /api/v2/workspaces/ws-1/vars",
    ]);
    expect(requests.every(({ auth }) => auth === `Bearer ${vaultMark}`)).toBe(true);
    const writes = requests.filter(({ method }) => method !== "GET").map(({ body }) => body.data.attributes);
    expect(writes).toEqual([
      { key: "ALPHA", value: values.ALPHA, category: "env", sensitive: true },
      { key: "BETA", value: values.BETA, category: "env", sensitive: true },
    ]);
  });

  it("reads the HCP token from the owner's Private vault when TFE_TOKEN is unset", async () => {
    const { run, calls } = setup(["hcp: {}"]);
    const { requests, address } = await startHcp();
    const result = await run(["app", "--to", "hcp"], { TFE_ADDRESS: address, OP_SERVICE_ACCOUNT_TOKEN: "inherited", OP_CONNECT_HOST: "http://connect", OP_ACCOUNT: "owner-account", FAKE_OP_WORKLOAD_PATH: "/usr/bin:/bin" });
    expect(result.status).toBe(0);
    expect(calls()).toContain("read-account owner-account\n");
    expect(calls().indexOf("op read")).toBeLessThan(calls().indexOf("op run"));
    expect(calls()).toContain("op read op://Private/HCP Terraform/credential\n");
    expect(calls()).not.toContain("read-not-as-owner");
    expect(calls() + result.output).not.toContain(vaultMark);
    expect(requests).toHaveLength(4);
    expect(requests.every(({ auth }) => auth === `Bearer ${vaultMark}`)).toBe(true);
  });

  it("uses the workload's TF_CLOUD_ORGANIZATION ahead of an exported TF_VAR_tfe_organization", async () => {
    const { run } = setup(["hcp: {}"]);
    const config = join(directory, "projects.yml");
    writeFileSync(config, readFileSync(config, "utf8").replace("    hcp_organization: example-org\n", ""));
    writeFileSync(join(directory, "checkout", ".env.op"), "ALPHA=op://app/runtime/ALPHA\nTF_CLOUD_ORGANIZATION=op://app/runtime/TF_CLOUD_ORGANIZATION\n");
    const dry = await run(["app", "--to", "hcp", "--dry-run"]);
    expect(dry.status).toBe(0);
    expect(dry.output).toContain("workspace $TF_CLOUD_ORGANIZATION/app-ws");
    const { requests, address } = await startHcp();
    // The workload's declared organization beats a shell-wide export.
    const result = await run(["app", "--to", "hcp"], { TFE_ADDRESS: address, TF_VAR_tfe_organization: "shell-org" });
    expect(result.status).toBe(0);
    expect(requests[0]?.url).toBe("/api/v2/organizations/workload-org/workspaces/app-ws");
  });

  it("refuses hcp with no organization from config, environment or references, before calling op", async () => {
    const { run, calls } = setup(["hcp: {}"]);
    const config = join(directory, "projects.yml");
    writeFileSync(config, readFileSync(config, "utf8").replace("    hcp_organization: example-org\n", ""));
    const result = await run(["app", "--to", "hcp"]);
    expect(result.status).toBe(1);
    expect(result.output).toContain("declare TF_CLOUD_ORGANIZATION");
    expect(calls()).toBe("");
  });

  it("names the Private vault item when the token is missing, before any HCP request", async () => {
    const { run, calls } = setup(["hcp: {}"]);
    const { requests, address } = await startHcp();
    const result = await run(["app", "--to", "hcp"], { TFE_ADDRESS: address, TFE_TOKEN: ownerMark, FAKE_OP_NO_ITEM: "1" });
    expect(result.status).toBe(1);
    expect(calls()).toContain("op read op://Private/HCP Terraform/credential\n");
    expect(calls()).not.toContain("op run");
    expect(result.output).toContain('titled "HCP Terraform", with the field "credential"');
    expect(requests).toEqual([]);
  });

  it("keeps resolver output private and skips HCP when workload resolution fails", async () => {
    const { run } = setup(["hcp: {}"]);
    const { requests, address } = await startHcp();
    const result = await run(["app", "--to", "hcp"], {
      TFE_ADDRESS: address, FAKE_OP_RESOLUTION_FAILURE: "1",
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("Unable to resolve workload variables for HCP sync");
    expectNoValues(result.output);
    expect(result.output).not.toContain(vaultMark);
    expect(requests).toEqual([]);
  });

  it("rejects direct invocation of the resolved HCP path even with inherited credentials", async () => {
    const { run, calls } = setup(["hcp: {}"]);
    const { requests, address } = await startHcp();
    const result = await run(["app", "--to", "hcp", "--resolved"], {
      ...values, TFE_ADDRESS: address, TFE_TOKEN: ownerMark, HARNESS_HCP_SYNC_TOKEN: ownerMark,
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("Usage: pnpm secrets:sync");
    expect(calls()).toBe("");
    expect(requests).toEqual([]);
  });

  it.each(["TFE_ADDRESS", "TFE_TOKEN"])("refuses hcp when %s is in the workload references", async (name) => {
    const { run, calls } = setup(["hcp: {}"]);
    writeFileSync(join(directory, "checkout", ".env.op"), `${name}=op://app/runtime/${name}\n`);
    const result = await run(["app", "--to", "hcp"], { TFE_ADDRESS: "http://127.0.0.1:9" });
    expect(result.status).toBe(1);
    expect(result.output).toContain(name);
    expect(calls()).toBe("");
  });

  it("refuses a target the project does not configure, before calling op", async () => {
    const { run, calls } = setup(["vercel: { environment: production }"]);
    const result = await run(["app", "--to", "github"]);
    expect(result.status).toBe(1);
    expect(result.output).toContain("secret_sync.github");
    expect(calls()).toBe("");
  });

  it("rejects unknown targets and flags", async () => {
    const { run, calls } = setup(["vercel: { environment: production }"]);
    for (const args of [["app", "--to", "netlify"], ["app", "--to", "vercel", "--force"], ["app"]]) {
      const result = await run(args);
      expect(result.status).toBe(1);
      expect(result.output).toContain("Usage: pnpm secrets:sync");
    }
    expect(calls()).toBe("");
  });
});

describe("secret_sync configuration", () => {
  function load(lines: string[]) {
    directory = mkdtempSync(join(tmpdir(), "secrets-sync-config-"));
    writeFileSync(join(directory, "projects.yml"), [
      "defaults: { default_branch: main, setup_script: scripts/setup.sh, issue_tracker: { type: github } }",
      "projects:",
      "  app:",
      "    remote: https://github.com/example/app.git",
      ...lines.map((line) => `    ${line}`),
    ].join("\n"));
    return loadProjectsConfig(join(directory, "projects.yml"), { resolveEnvironment: false, localConfigPath: null });
  }

  it("parses targets and their options", async () => {
    const projects = await load(["hcp_workspace: app-ws", "secret_sync: { workers: {}, hcp: null, github: { repo: example/app, environment: prod } }"]);
    expect(projects.app?.secretSync).toEqual({ workers: {}, hcp: {}, github: { repo: "example/app", environment: "prod" } });
  });

  it("rejects secret_sync in the public projects.yml", async () => {
    await load(["secret_sync: { workers: {} }"]).catch(() => undefined);
    await expect(loadProjectsConfig(join(directory, "projects.yml"), { resolveEnvironment: false })).rejects.toThrow("move it from projects.yml to projects.local.yml");
  });

  it.each([
    [["secret_sync: { hcp: {} }"], "requires hcp_workspace"],
    [["secret_sync: { vercel: {} }"], "secret_sync.vercel.environment must be a non-empty string"],
    [["secret_sync: { github: { repo: --help } }"], "must not start with"],
    [["secret_sync: { netlify: {} }"], "secret_sync.netlify is not supported"],
    [["secret_sync: {}"], "at least one target"],
  ])("rejects %j", async (lines, message) => {
    await expect(load(lines)).rejects.toThrow(message);
  });
});
