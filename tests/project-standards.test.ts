import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse, stringify } from "yaml";
import { attestLocalGates, harnessLocalGates, localStandardsProofStep, missingStorybookWarning, projectStandardsWorkflow, referencesCheckName, referencesCheckScript, runStandardsCommand, secretProtectionSteps, secretScanName, skipWhenAttested, publishBootstrap, standardsCheckName, validateLocalStandards, verifyRemoteStandards } from "../src/project-standards.js";
import { badRuntimeReferenceLines } from "../src/workload-secrets.js";
import type { ProjectDefinition } from "../src/project-config.js";
import type { SetupCommandRunner } from "../src/session/project-setup.js";

const exec = promisify(execFile);
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const check = { command: process.execPath, args: ["-e", "process.exit(0)"], required: true };
const project: ProjectDefinition = {
  name: "fixture", remote: "https://github.com/example/fixture.git", defaultBranch: "main", setupScript: "scripts/setup.sh",
  issueTracker: { type: "github", repository: "example/fixture" }, quality: { lint: check, format: check }, verification: [], workflows: [],
};
async function repository(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "standards-"));
  roots.push(root);
  await exec("git", ["init", "--initial-branch", "main", root]);
  await exec("git", ["config", "user.name", "Fixture"], { cwd: root });
  await exec("git", ["config", "user.email", "fixture@localhost"], { cwd: root });
  await mkdir(join(root, "scripts"));
  await writeFile(join(root, "scripts/setup.sh"), "#!/bin/sh\nexit 0\n");
  await writeFile(join(root, ".gitignore"), ".env\n.env.*\n*.env\n!.env.example\n");
  return root;
}
async function commit(root: string): Promise<void> {
  await exec("git", ["add", "."], { cwd: root });
  await exec("git", ["commit", "-m", "scaffold"], { cwd: root });
}

describe("local standards", () => {
  it("validates an unborn registered scaffold without remote or network", async () => {
    const path = await repository();
    await expect(validateLocalStandards({ project, path, bootstrap: true })).resolves.toMatchObject({ status: "locally-validated", checks: 2 });
    expect((await exec("git", ["remote"], { cwd: path })).stdout).toBe("");
  });
  it("fails missing required checks, missing executables, and failing commands", async () => {
    const path = await repository();
    await expect(validateLocalStandards({ project: { ...project, quality: undefined }, path })).rejects.toThrow("lint and format");
    for (const command of [{ ...check, command: "missing-fixture-check" }, { ...check, args: ["-e", "process.exit(3)"] }]) {
      await expect(validateLocalStandards({ project: { ...project, quality: { lint: command, format: check } }, path })).rejects.toThrow("required local check 1 failed");
    }
  });
  it("warns when a UI project has no Storybook and clears once Storybook is present", async () => {
    const path = await repository();
    await expect(validateLocalStandards({ project, path })).resolves.toMatchObject({ warnings: [], optionalFailures: 0 });
    await writeFile(join(path, "package.json"), JSON.stringify({ dependencies: { next: "16.0.0" } }));
    await expect(validateLocalStandards({ project, path, bootstrap: true })).resolves.toMatchObject({ warnings: [] });
    await rm(join(path, "package.json"));
    await mkdir(join(path, "packages/web"), { recursive: true });
    await writeFile(join(path, "packages/web/package.json"), JSON.stringify({ dependencies: { next: "16.0.0" } }));
    await expect(validateLocalStandards({ project, path })).resolves.toMatchObject({ warnings: [missingStorybookWarning], optionalFailures: 1 });
    for (const manifest of [{ scripts: { storybook: "storybook dev" } }, { devDependencies: { "@storybook/nextjs-vite": "10.0.0" } }]) {
      await writeFile(join(path, "packages/web/package.json"), JSON.stringify({ dependencies: { next: "16.0.0" }, ...manifest }));
      await expect(validateLocalStandards({ project, path })).resolves.toMatchObject({ warnings: [] });
    }
    await writeFile(join(path, "packages/web/package.json"), JSON.stringify({ dependencies: { next: "16.0.0" } }));
    await mkdir(join(path, "packages/web/.storybook"));
    await writeFile(join(path, "packages/web/.storybook/main.ts"), "export default {};\n");
    await expect(validateLocalStandards({ project, path })).resolves.toMatchObject({ warnings: [] });
  });
  it("rejects a tracked .env.op that holds anything but runtime references, naming line numbers only", async () => {
    const path = await repository();
    await writeFile(join(path, ".gitignore"), ".env\n.env.*\n*.env\n!.env.example\n!.env.op\n");
    await mkdir(join(path, "infrastructure"));
    await writeFile(join(path, "infrastructure/.env.op"), "API_TOKEN=op://app/runtime/API_TOKEN\n\nDB_URL=postgres-value-not-a-reference\n");
    await exec("git", ["add", "."], { cwd: path });
    const failure = validateLocalStandards({ project, path });
    await expect(failure).rejects.toThrow("infrastructure/.env.op may hold only blank lines and NAME=op://<vault>/runtime/NAME references; fix line 3");
    await expect(failure).rejects.not.toThrow("postgres-value");
    await writeFile(join(path, "infrastructure/.env.op"), "API_TOKEN=op://app/runtime/API_TOKEN\n");
    await expect(validateLocalStandards({ project, path })).resolves.toMatchObject({ status: "locally-validated" });
  });
  it("requires every .env file to be ignored and reports tracked ones without untracking", async () => {
    const path = await repository();
    await expect(validateLocalStandards({ project, path })).resolves.toMatchObject({ status: "locally-validated" });
    await writeFile(join(path, ".gitignore"), ".env\n");
    await expect(validateLocalStandards({ project, path })).rejects.toThrow(/\.env\.local is not ignored.*nested\/\.env\.production is not ignored.*"\.env\.\*"/);
    await writeFile(join(path, ".gitignore"), ".env\n.env.*\n!.env.example\n");
    await expect(validateLocalStandards({ project, path })).rejects.toThrow(/config\.env is not ignored.*nested\/config\.env is not ignored/);
    await writeFile(join(path, ".gitignore"), ".env*\n*.env\n");
    await expect(validateLocalStandards({ project, path })).rejects.toThrow(".env.example is ignored");
    await writeFile(join(path, ".gitignore"), ".env\n.env.*\n*.env\n!.env.example\n");
    await expect(validateLocalStandards({ project: { ...project, envFiles: [{ source: ".env", destination: "supabase/secrets.local" }] }, path })).rejects.toThrow("supabase/secrets.local is not ignored");
    await mkdir(join(path, "apps/web"), { recursive: true });
    await writeFile(join(path, "apps/web/.env.local"), "VALUE=fixture\n");
    await writeFile(join(path, ".env.example"), "VALUE=\n");
    await writeFile(join(path, "apps/web/app.env"), "VALUE=fixture\n");
    await exec("git", ["add", "-f", "apps/web/.env.local", "apps/web/app.env", ".env.example"], { cwd: path });
    await expect(validateLocalStandards({ project, path })).rejects.toThrow(/tracked env files[^:]*: apps\/web\/\.env\.local, apps\/web\/app\.env\./);
    expect((await exec("git", ["ls-files", "apps/web/.env.local"], { cwd: path })).stdout.trim()).toBe("apps/web/.env.local");
  });
  it("reruns checks after source/config edits and rejects mutating format checks", async () => {
    const path = await repository();
    const first = await validateLocalStandards({ project, path });
    await writeFile(join(path, "README.md"), "# Changed\n");
    const second = await validateLocalStandards({ project, path });
    expect(second.fingerprint).not.toBe(first.fingerprint);
    const mutate = { ...check, args: ["-e", "require('fs').writeFileSync('README.md','changed again')"] };
    await expect(validateLocalStandards({ project: { ...project, quality: { lint: check, format: mutate } }, path })).rejects.toThrow("non-mutating");
    await expect(validateLocalStandards({ project: { ...project, verification: [{ ...check, args: ["-e", "process.exit(1)"] }] }, path })).rejects.toThrow("check 3 failed");
  });
  it("validates source deletions and detects files deleted by checks", async () => {
    const path = await repository();
    await writeFile(join(path, "README.md"), "# Fixture\n");
    await commit(path);
    const before = await validateLocalStandards({ project, path });
    await rm(join(path, "README.md"));
    const after = await validateLocalStandards({ project, path });
    expect(after.checks).toBe(2);
    expect(after.fingerprint).not.toBe(before.fingerprint);
    await writeFile(join(path, "README.md"), "# Fixture\n");
    const remove = { ...check, args: ["-e", "require('fs').unlinkSync('README.md')"] };
    await expect(validateLocalStandards({ project: { ...project, quality: { lint: check, format: remove } }, path })).rejects.toThrow("non-mutating");
  });
  it("reports optional failures without claiming they passed", async () => {
    const path = await repository();
    await expect(validateLocalStandards({ project: { ...project, verification: [{ ...check, required: false, args: ["-e", "process.exit(1)"] }] }, path })).resolves.toMatchObject({ optionalFailures: 1 });
  });
  it("rejects feature files and later history in the bootstrap exception", async () => {
    const path = await repository();
    await writeFile(join(path, "feature.ts"), "export const feature = true;\n");
    await expect(validateLocalStandards({ project, path, bootstrap: true })).rejects.toThrow("outside the setup/quality scaffold");
    await rm(join(path, "feature.ts"));
    await commit(path);
    await writeFile(join(path, "README.md"), "# Second\n");
    await commit(path);
    await expect(validateLocalStandards({ project, path, bootstrap: true })).rejects.toThrow("initial scaffold");
  });
  it("publishes only a freshly validated initial scaffold to an empty planned remote", async () => {
    const path = await repository();
    const remote = join(path, "..", `${path.split("/").at(-1)}-remote.git`);
    roots.push(remote);
    await exec("git", ["init", "--bare", remote]);
    await exec("git", ["remote", "add", "origin", remote], { cwd: path });
    await commit(path);
    const definition = { ...project, remote };
    await publishBootstrap({ project: definition, path });
    await expect(publishBootstrap({ project: definition, path })).rejects.toThrow("remote already has refs");
    expect((await exec("git", ["ls-remote", remote])).stdout).toContain("refs/heads/main");
  });
  it("blocks publication after a formerly passing command fails, even with hooks disabled", async () => {
    const path = await repository();
    await commit(path);
    await validateLocalStandards({ project, path });
    await exec("git", ["config", "core.hooksPath", "/dev/null"], { cwd: path });
    const failing = { ...project, quality: { lint: { ...check, args: ["-e", "process.exit(1)"] }, format: check } };
    await expect(publishBootstrap({ project: failing, path })).rejects.toThrow("required local check");
  });
});

function provider(overrides: Record<string, unknown> = {}): SetupCommandRunner {
  const sha = "a".repeat(40);
  const responses: Record<string, unknown> = {
    "branches/main": { commit: { sha } },
    [`contents/.github/workflows/standards.yml?ref=${sha}`]: { encoding: "base64", content: Buffer.from(projectStandardsWorkflow(project)).toString("base64") },
    [`actions/workflows/standards.yml/runs?head_sha=${sha}&branch=main&event=push&per_page=1`]: { workflow_runs: [{ id: 12, head_sha: sha, status: "completed", conclusion: "success" }] },
    "actions/runs/12/jobs?per_page=100": { jobs: [{ name: standardsCheckName, conclusion: "success", steps: [{ name: referencesCheckName, conclusion: "success" }, { name: "Check 1", conclusion: "success" }, { name: "Check 2", conclusion: "success" }] }] },
    "branches/main/protection": { required_status_checks: { strict: true, contexts: [standardsCheckName] }, enforce_admins: { enabled: true } },
    ...overrides,
  };
  return vi.fn(async (_command, args) => ({ code: 0, stdout: JSON.stringify(responses[args[1].replace("repos/example/fixture/", "")]), stderr: "" }));
}
describe("remote standards", () => {
  it("preserves logical project identity when the repository name differs", () => {
    const workflow = parse(projectStandardsWorkflow({ ...project, name: "logical-fixture" }));
    expect(workflow.jobs.standards.env.HARNESS_PROJECT_NAME).toBe("logical-fixture");
  });
  it("runs once per pull request commit and never cancels default-branch runs", () => {
    const workflow = parse(projectStandardsWorkflow(project));
    expect(workflow.on).toEqual({ push: { branches: ["main"] }, pull_request: { branches: ["main"] } });
    expect(workflow.concurrency).toEqual({ group: "${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.ref || github.sha }}", "cancel-in-progress": true });
    expect(workflow.jobs.standards.steps[0].id).toBe("proof");
  });
  it("selects the runner from the CI_RUNNER repository variable with a hosted fallback", () => {
    expect(parse(projectStandardsWorkflow(project)).jobs.standards["runs-on"]).toBe("${{ vars.CI_RUNNER || 'ubuntu-latest' }}");
  });
  it("requires successful current CI, exact project commands, and enforced protection", async () => {
    await expect(verifyRemoteStandards(project, provider())).resolves.toMatchObject({ status: "remotely-enforced" });
    await expect(verifyRemoteStandards(project, provider({ "branches/main/protection": {} }))).resolves.toMatchObject({ status: "blocked" });
    const sha = "a".repeat(40);
    await expect(verifyRemoteStandards(project, provider({ [`contents/.github/workflows/standards.yml?ref=${sha}`]: { encoding: "base64", content: Buffer.from("unverified workflow").toString("base64") } }))).resolves.toMatchObject({ status: "blocked" });
    await expect(verifyRemoteStandards(project, provider({ "actions/runs/12/jobs?per_page=100": { jobs: [] } }))).resolves.toMatchObject({ status: "blocked" });
    const withoutReferences = { jobs: [{ name: standardsCheckName, conclusion: "success", steps: [{ name: "Check 1", conclusion: "success" }, { name: "Check 2", conclusion: "success" }] }] };
    await expect(verifyRemoteStandards(project, provider({ "actions/runs/12/jobs?per_page=100": withoutReferences }))).resolves.toMatchObject({ status: "blocked" });
    await expect(verifyRemoteStandards(project, provider({ [`actions/workflows/standards.yml/runs?head_sha=${sha}&branch=main&event=push&per_page=1`]: { workflow_runs: [] } }))).resolves.toMatchObject({ status: "blocked" });
  });
  it("keeps denied/unavailable and unsupported providers explicit without leaking output", async () => {
    const result = await verifyRemoteStandards(project, async () => ({ code: 1, stdout: "private provider output", stderr: "403" }));
    expect(result.status).toBe("blocked");
    expect(JSON.stringify(result)).not.toContain("private provider output");
    expect((await verifyRemoteStandards({ ...project, issueTracker: { type: "other" } }, provider())).status).toBe("unsupported");
  });
});

it("scans committed PR content with an empty staging area and never echoes findings", async () => {
  const path = await repository();
  await commit(path);
  const base = (await exec("git", ["rev-parse", "HEAD"], { cwd: path })).stdout.trim();
  const secret = ["sb_secret", "x".repeat(24)].join("_");
  await writeFile(join(path, "README.md"), `# Fixture\n${secret}\n`);
  await commit(path);
  expect((await exec("git", ["diff", "--cached"], { cwd: path })).stdout).toBe("");
  const script = resolve("scripts/check-sensitive-content.ts");
  const loader = resolve("node_modules/tsx/dist/loader.mjs");
  try {
    await exec(process.execPath, ["--import", loader, script, "--base", base], { cwd: path });
    throw new Error("expected scan to fail");
  } catch (error) {
    const failure = error as { code: number; stderr: string; stdout: string };
    expect(failure.code).toBe(1);
    expect(failure.stderr).toContain("Sensitive content detected in committed changes");
    expect(failure.stderr + failure.stdout).not.toContain(secret);
  }
});

it("check:references fails on a tracked .env.op value without echoing it, and passes on references", async () => {
  const path = await repository();
  await writeFile(join(path, ".env.op"), "TOKEN=op://app/runtime/TOKEN\nPASTED=value-that-must-not-print\n");
  await exec("git", ["add", "-f", ".env.op"], { cwd: path });
  const script = resolve("scripts/check-references.ts");
  const loader = resolve("node_modules/tsx/dist/loader.mjs");
  const failure = await exec(process.execPath, ["--import", loader, script], { cwd: path }).then(() => undefined, (error: { code: number; stderr: string; stdout: string }) => error);
  expect(failure?.code).toBe(1);
  expect(failure?.stderr).toContain(".env.op may hold only blank lines and NAME=op://<vault>/runtime/NAME references; fix line 2");
  expect(`${failure?.stderr}${failure?.stdout}`).not.toContain("value-that-must-not-print");
  await writeFile(join(path, ".env.op"), "TOKEN=op://app/runtime/TOKEN\n");
  expect((await exec(process.execPath, ["--import", loader, script], { cwd: path })).stdout).toContain("1 references file checked; each holds only 1Password references");
});

it("prepares and validates a registered project without resolving unrelated provider targets", async () => {
  const root = await repository();
  const path = join(root, "planned");
  const quality = { lint: check, format: check };
  await writeFile(join(root, "projects.yml"), stringify({
    defaults: { default_branch: "main", setup_script: "scripts/setup.sh", issue_tracker: { type: "github" } },
    projects: {
      fixture: { remote: project.remote, quality },
      unrelated: { remote: "https://example.invalid/unrelated.git", tool_mappings: { crm: { provider: "attio", targets: [{ id: "${HARNESS_STANDARDS_UNSET_TARGET}", access: "read" }] } } },
    },
  }));
  const script = resolve("scripts/project-standards.ts");
  const loader = resolve("node_modules/tsx/dist/loader.mjs");
  await exec(process.execPath, ["--import", loader, script, "prepare", "fixture", path], { cwd: root });
  const result = await exec(process.execPath, ["--import", loader, script, "bootstrap", "fixture", path], { cwd: root });
  expect(result.stdout).toContain("locally-validated: 2 checks executed");
  expect((await exec("git", ["remote"], { cwd: path })).stdout).toBe("");
});

describe("local gate proof", () => {
  it("lets a pull request skip every generated project step except the proof, checkout and secret protection", () => {
    const workflow = parse(projectStandardsWorkflow(project));
    const [proof, checkout, ...rest] = workflow.jobs.standards.steps;
    expect(workflow.permissions).toEqual({ contents: "read", statuses: "read" });
    expect(proof).toEqual(localStandardsProofStep);
    expect(proof.if).toBe("github.event_name == 'pull_request' && vars.LOCAL_GATES == 'allow' && github.event.pull_request.head.repo.full_name == github.repository");
    expect(checkout).toEqual({ uses: "actions/checkout@v4", with: { "persist-credentials": false, "fetch-depth": "${{ github.event_name != 'pull_request' && 1 || 0 }}" } });
    expect(rest.slice(0, secretProtectionSteps.length)).toEqual(secretProtectionSteps);
    expect(rest.slice(secretProtectionSteps.length).every((step: { if?: string }) => step.if === skipWhenAttested)).toBe(true);
  });
  it("keeps the harness secret scan identical to the generated project steps", async () => {
    const steps: { name?: string; run?: string; if?: string }[] = parse(await readFile(resolve(".github/workflows/quality.yml"), "utf8")).jobs.quality.steps;
    const generated = secretProtectionSteps.filter((step) => step.name !== referencesCheckName);
    expect(steps.filter((step) => generated.some((candidate) => candidate.name === step.name))).toEqual(generated);
    expect(generated.map((step) => step.name)).toContain(secretScanName);
    expect(steps.find((step) => step.run === "pnpm check:references")).not.toHaveProperty("if");
  });
  it("checks references files in project CI the same way the commit guard does", async () => {
    const path = await repository();
    const lines = ["A=op://app/runtime/A", "", "B=op://app/runtime/C", "C=plain-value", "D=op://two vaults.x/runtime/D", "E=op://app/runtime/E\r", "#comment"];
    await writeFile(join(path, ".env.op"), `${lines.join("\n")}\n`);
    await mkdir(join(path, "nested"));
    await writeFile(join(path, "nested/.env.op"), "OK=op://app/runtime/OK\n");
    await writeFile(join(path, "not.env.op"), "ignored-by-name\n");
    await exec("git", ["add", "-f", ".env.op", "nested/.env.op", "not.env.op"], { cwd: path });
    const expected = badRuntimeReferenceLines(`${lines.join("\n")}\n`).join(",");
    expect(expected).toBe("3,4,7");
    const failure = await exec("bash", ["-c", referencesCheckScript], { cwd: path }).then(() => undefined, (error: { code: number; stdout: string }) => error);
    expect(failure?.code).toBe(1);
    expect(failure?.stdout.trim()).toBe(`::error file=.env.op::.env.op may hold only blank lines and NAME=op://<vault>/runtime/NAME references; fix line ${expected} and set the value in 1Password`);
    await writeFile(join(path, ".env.op"), "A=op://app/runtime/A\n");
    await expect(exec("bash", ["-c", referencesCheckScript], { cwd: path })).resolves.toBeDefined();
  });
  it("keeps the harness proof identical and never skips sensitive-content scanning", async () => {
    const workflow = parse(await readFile(resolve(".github/workflows/quality.yml"), "utf8"));
    const steps: { if?: string; run?: string }[] = workflow.jobs.quality.steps;
    expect(workflow.permissions.statuses).toBe("read");
    expect(steps[0]).toEqual(localStandardsProofStep);
    for (const gate of harnessLocalGates) expect(steps.find((step) => step.run === gate.join(" "))?.if).toBe(skipWhenAttested);
    const scan = steps.find((step) => step.run?.includes("check:sensitive"));
    expect(scan?.if).toBe("github.event_name == 'pull_request'");
  });
  it("reports attested only for a successful Local standards status", async () => {
    const root = await mkdtemp(join(tmpdir(), "proof-"));
    roots.push(root);
    const bodies: Record<string, unknown> = {
      "/passed": { statuses: [{ context: "other", state: "success" }, { context: "Local standards", state: "success" }] },
    };
    const server = createServer((request, response) => {
      const body = bodies[request.url ?? ""];
      response.writeHead(body ? 200 : 404).end(JSON.stringify(body ?? {}));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as { port: number }).port;
    try {
      for (const [path, expected] of [["/passed", "attested=true\n"], ["/missing", ""]]) {
        const output = join(root, `output${path.slice(1)}`);
        await writeFile(output, "");
        await exec("bash", ["-c", localStandardsProofStep.run], { env: { ...process.env, STATUS_URL: `http://127.0.0.1:${port}${path}`, GH_TOKEN: "fixture", GITHUB_OUTPUT: output } });
        expect(await readFile(output, "utf8")).toBe(expected);
      }
      server.close();
      const output = join(root, "output-closed");
      await writeFile(output, "");
      await exec("bash", ["-c", localStandardsProofStep.run], { env: { ...process.env, STATUS_URL: `http://127.0.0.1:${port}/closed`, GH_TOKEN: "fixture", GITHUB_OUTPUT: output } });
      expect(await readFile(output, "utf8")).toBe("");
    } finally {
      server.close();
    }
  });
  async function attestFixture() {
    const path = await repository();
    const remote = join(path, "..", `${path.split("/").at(-1)}-remote.git`);
    roots.push(remote);
    await exec("git", ["init", "--bare", remote]);
    await exec("git", ["remote", "add", "origin", remote], { cwd: path });
    await commit(path);
    const posted: string[][] = [];
    const run: SetupCommandRunner = async (command, args, options) => {
      if (command === "gh") { posted.push(args); return { code: 0, stdout: "{}", stderr: "" }; }
      if (args[0] === "remote") return { code: 0, stdout: "git@github.com:example/fixture.git\n", stderr: "" };
      return runStandardsCommand(command, args, options);
    };
    return { path, remote, posted, run };
  }
  it("pushes a freshly validated clean commit and posts its Local standards status", async () => {
    const { path, remote, posted, run } = await attestFixture();
    const sha = (await exec("git", ["rev-parse", "HEAD"], { cwd: path })).stdout.trim();
    await expect(attestLocalGates({ path, run, defaultBranch: "trunk", validate: async () => 2 })).resolves.toEqual({ sha, checks: 2 });
    expect((await exec("git", ["rev-parse", "main"], { cwd: remote })).stdout.trim()).toBe(sha);
    expect(posted).toEqual([["api", "--method", "POST", `repos/example/fixture/statuses/${sha}`, "-f", "state=success", "-f", "context=Local standards", "-f", "description=2 checks passed locally"]]);
  });
  it("posts nothing for uncommitted changes, failing checks, or checks that edit the tree", async () => {
    const { path, remote, posted, run } = await attestFixture();
    await writeFile(join(path, "draft.txt"), "uncommitted");
    await expect(attestLocalGates({ path, run, defaultBranch: "trunk", validate: async () => 2 })).rejects.toThrow("commit or remove every change");
    await rm(join(path, "draft.txt"));
    await expect(attestLocalGates({ path, run, defaultBranch: "trunk", validate: async () => { throw new Error("check failed"); } })).rejects.toThrow("check failed");
    await expect(attestLocalGates({ path, run, defaultBranch: "trunk", validate: async () => { await writeFile(join(path, "generated.txt"), "x"); return 2; } })).rejects.toThrow("commit or remove every change");
    await expect(attestLocalGates({ path, run, defaultBranch: "main", validate: async () => 2 })).rejects.toThrow("attest a feature branch");
    expect(posted).toEqual([]);
    expect((await exec("git", ["branch", "--list"], { cwd: remote })).stdout).toBe("");
  });
});
