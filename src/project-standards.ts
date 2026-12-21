import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { stringify } from "yaml";
import { requireProjectQuality, type ProjectDefinition, type WorkflowCommand } from "./project-config.js";
import { findSensitiveContent } from "./sensitive-content.js";
import { referencesFileName, referencesFilesViolations } from "./workload-secrets.js";
import type { SetupCommandRunner } from "./session/project-setup.js";

const execute = promisify(execFile);
export const standardsWorkflowPath = ".github/workflows/standards.yml";
export const standardsCheckName = "Project standards";

export const runStandardsCommand: SetupCommandRunner = async (command, args, options) => {
  try {
    const { stdout, stderr } = await execute(command, args, { ...options, maxBuffer: 16 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    // Command output can contain credentials. Only status crosses this boundary.
    const code = (error as NodeJS.ErrnoException).code;
    return { code: typeof code === "number" ? code : 1, stdout: "", stderr: code === "ENOENT" ? "executable missing" : "command failed" };
  }
};

function checks(project: ProjectDefinition): WorkflowCommand[] {
  const quality = requireProjectQuality(project);
  return [quality.lint, quality.format, ...project.verification];
}

function shellCommand(command: WorkflowCommand): string {
  if ([command.command, ...command.args].some((value) => value.includes("${{"))) throw new Error("project commands must not contain provider expressions; use environment references inside project-owned scripts");
  return [command.command, ...command.args].map((value) => `'${value.replaceAll("'", "'\\''")}'`).join(" ");
}

export const localStandardsContext = "Local standards";
export const skipWhenAttested = "steps.proof.outputs.attested != 'true'";

// Reads the commit status `standards attest` posts. Retries briefly because attest posts it right after its push.
const proofScript = `node --input-type=module <<'EOF'
import { appendFileSync } from "node:fs";
for (let attempt = 0; attempt < 4; attempt += 1) {
  if (attempt) await new Promise((resolve) => setTimeout(resolve, 5000));
  let statuses = [];
  try {
    const response = await fetch(process.env.STATUS_URL, { headers: { authorization: \`Bearer \${process.env.GH_TOKEN}\`, accept: "application/vnd.github+json" } });
    if (!response.ok) break;
    statuses = (await response.json()).statuses ?? [];
  } catch {
    break;
  }
  if (statuses.some((status) => status.context === "${localStandardsContext}" && status.state === "success")) {
    appendFileSync(process.env.GITHUB_OUTPUT, "attested=true\\n");
    console.log("Local standards passed on this commit; skipping repeated checks");
    process.exit(0);
  }
}
console.log("No local standards proof; running every check");
EOF
`;

// Off unless the repository variable LOCAL_GATES is `allow`; pushes always run every check.
export const localStandardsProofStep = {
  name: "Local standards proof",
  id: "proof",
  // Fork pull requests always run every check.
  if: "github.event_name == 'pull_request' && vars.LOCAL_GATES == 'allow' && github.event.pull_request.head.repo.full_name == github.repository",
  env: {
    GH_TOKEN: "${{ github.token }}",
    STATUS_URL: "${{ github.api_url }}/repos/${{ github.repository }}/commits/${{ github.event.pull_request.head.sha }}/status",
  },
  run: proofScript,
};

// gitleaks is built from its Go module, so the Go checksum database verifies the pinned version.
export const gitleaksModule = "github.com/zricethezav/gitleaks/v8@v8.30.1";
export const referencesCheckName = "References files";
export const secretScanName = "Secret scan";
const pullRequestOnly = "github.event_name == 'pull_request'";

// Mirrors badRuntimeReferenceLines for projects that do not carry the harness. Prints line numbers only: a bad line may be a pasted value.
export const referencesCheckScript = `status=0
while IFS= read -r -d '' file; do
  [ "\${file##*/}" = "${referencesFileName}" ] || continue
  lines=$(sed 's/\\r$//' "$file" | { grep -nvE '^$|^([A-Za-z_][A-Za-z0-9_]*)=op://[A-Za-z0-9_. -]+/runtime/\\1$' || true; } | cut -d: -f1 | paste -sd, -)
  if [ -n "$lines" ]; then
    echo "::error file=$file::$file may hold only blank lines and NAME=op://<vault>/runtime/NAME references; fix line $lines and set the value in 1Password"
    status=1
  fi
done < <(git ls-files -z)
exit "$status"
`;

// Scans only the pull request's own commits, so findings in older history do not fail every project at once.
export const secretScanScript = `go install ${gitleaksModule}
"$(go env GOPATH)/bin/gitleaks" git --redact --verbose --no-banner --log-opts="$BASE_SHA..$HEAD_SHA" .
`;

// Never skipped by the local standards proof, like the harness's sensitive-content scan: attestation proves the owner's checks ran, not that nothing leaked.
export const secretProtectionSteps = [
  { name: referencesCheckName, run: referencesCheckScript },
  { name: "Install Go for gitleaks", if: pullRequestOnly, uses: "actions/setup-go@v5", with: { "go-version": "stable", cache: false } },
  {
    name: secretScanName,
    if: pullRequestOnly,
    env: { BASE_SHA: "${{ github.event.pull_request.base.sha }}", HEAD_SHA: "${{ github.event.pull_request.head.sha }}" },
    run: secretScanScript,
  },
];

// A narrow generated contract makes it possible to verify what CI actually runs.
// Existing custom workflows remain untouched and require separate onboarding.
export function projectStandardsWorkflow(project: ProjectDefinition): string {
  const workflow = stringify({
    name: standardsCheckName,
    on: { push: { branches: [project.defaultBranch] }, pull_request: { branches: [project.defaultBranch] } },
    // One run per PR commit: a newer push cancels the older run. Default-branch runs verify merges, so each
    // commit gets its own group; a shared group would still cancel a pending run.
    concurrency: { group: "${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.ref || github.sha }}", "cancel-in-progress": true },
    permissions: { contents: "read", statuses: "read" },
    jobs: { standards: {
      name: standardsCheckName,
      // Repository variable CI_RUNNER selects a self-hosted runner; unset falls back to hosted.
      "runs-on": "${{ vars.CI_RUNNER || 'ubuntu-latest' }}",
      env: { HARNESS_ROOT: "${{ github.workspace }}", HARNESS_PROJECT_NAME: project.name },
      steps: [
        localStandardsProofStep,
        // The secret scan needs the pull request's base commit, so pull requests fetch full history.
        { uses: "actions/checkout@v4", with: { "persist-credentials": false, "fetch-depth": "${{ github.event_name == 'pull_request' && 0 || 1 }}" } },
        ...secretProtectionSteps,
        { name: "Project setup", if: skipWhenAttested, run: shellCommand({ command: "bash", args: [project.setupScript, "bootstrap"], required: true }) },
        ...checks(project).map((command, index) => ({ name: `Check ${index + 1}`, if: skipWhenAttested, run: shellCommand(command), ...(command.required ? {} : { "continue-on-error": true }) })),
      ],
    } },
  });
  if (findSensitiveContent(workflow.split("\n").map((line) => `+${line}`).join("\n")).length) throw new Error("workflow contains likely sensitive content; use project-owned scripts and environment references");
  return workflow;
}

const scaffoldFiles = new Set([
  "README.md", "LICENSE", ".gitignore", ".gitattributes", ".editorconfig", ".env.example",
  "package.json", "pnpm-lock.yaml", "package-lock.json", "yarn.lock", "pnpm-workspace.yaml",
  "pyproject.toml", "uv.lock", "requirements.txt", "ruff.toml", ".ruff.toml",
  "biome.json", "biome.jsonc", "tsconfig.json", ".prettierignore", ".prettierrc", ".prettierrc.json",
  "eslint.config.js", "eslint.config.mjs", "eslint.config.ts", "prettier.config.js", "prettier.config.mjs",
  "scripts/setup.sh", standardsWorkflowPath,
]);

export interface StandardsOptions {
  project: ProjectDefinition;
  path: string;
  bootstrap?: boolean;
  run?: SetupCommandRunner;
}

async function commandOutput(options: StandardsOptions, command: string, args: string[]): Promise<string> {
  const result = await (options.run ?? runStandardsCommand)(command, args, {
    cwd: options.path,
    env: { ...process.env, HARNESS_PROJECT_NAME: options.project.name, HARNESS_ROOT: process.cwd() },
  });
  if (result.code !== 0) throw new Error(`${command === "git" ? "repository check" : "project check"} failed (exit ${result.code}); verify executable, dependencies, and command configuration locally`);
  return result.stdout;
}

async function snapshot(options: StandardsOptions): Promise<string> {
  const paths = (await commandOutput(options, "git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean).sort();
  const hash = createHash("sha256").update(JSON.stringify(options.project));
  for (const path of new Set(paths)) {
    if (options.bootstrap && !scaffoldFiles.has(path) && !/^scripts\/quality\.[a-z]+$/.test(path)) {
      throw new Error("bootstrap contains files outside the setup/quality scaffold; use an issue-bound worktree for feature work");
    }
    const file = join(options.path, path);
    const metadata = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!metadata) {
      hash.update(path).update("deleted");
      continue;
    }
    if (!metadata.isFile()) throw new Error("standards validation requires regular files; review symlinks and submodules locally");
    hash.update(path).update(String(metadata.mode)).update(await readFile(file));
  }
  return hash.digest("hex");
}

async function requireBootstrap(options: StandardsOptions): Promise<void> {
  const branch = (await commandOutput(options, "git", ["symbolic-ref", "--short", "HEAD"])).trim();
  if (branch !== options.project.defaultBranch) throw new Error("bootstrap requires the initial integration branch; use normal session setup for feature work");
  const commits = await commandOutput(options, "git", ["rev-list", "--all", "--count"]);
  if (Number(commits.trim()) > 1) throw new Error("bootstrap is limited to the initial scaffold; use normal session setup");
}

// UI heuristic: a UI framework dependency in any package.json. Storybook detection matches the session-completion UI stories check.
const uiFrameworks = ["react", "react-native", "next", "vue", "svelte"];
export const missingStorybookWarning = "project has a user interface but no Storybook; set it up as described in projects with a user interface";

async function storybookWarnings(options: StandardsOptions): Promise<string[]> {
  const paths = (await commandOutput(options, "git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  let ui = false;
  let storybook = paths.some((path) => path.startsWith(".storybook/") || path.includes("/.storybook/"));
  for (const path of paths.filter((path) => path === "package.json" || path.endsWith("/package.json"))) {
    const manifest = await readFile(join(options.path, path), "utf8").then(JSON.parse).catch(() => ({}));
    const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies });
    ui ||= dependencies.some((name) => uiFrameworks.includes(name));
    storybook ||= Boolean(manifest.scripts?.storybook) || dependencies.some((name) => name.startsWith("@storybook/"));
  }
  return ui && !storybook ? [missingStorybookWarning] : [];
}

// Probe paths stand for every .env, .env.* and *.env file at any depth; an unborn path is enough for check-ignore.
const ignoredEnvProbes = [".env", ".env.local", "config.env", "nested/.env", "nested/.env.production", "nested/config.env"];
const keptEnvProbes = [".env.example", "nested/.env.example"];
export const envIgnoreLines = [".env", ".env.*", "*.env", "!.env.example"];

async function ignoredPaths(options: StandardsOptions, paths: string[]): Promise<Set<string>> {
  // --no-index evaluates ignore rules even for tracked files; exit 1 means none matched.
  const result = await (options.run ?? runStandardsCommand)("git", ["-c", "core.quotePath=false", "check-ignore", "--no-index", "--", ...paths], { cwd: options.path, env: process.env });
  if (result.code > 1) throw new Error(`repository check failed (exit ${result.code}); verify Git and the repository's ignore files locally`);
  return new Set(result.code === 0 ? result.stdout.split("\n").filter(Boolean) : []);
}

// Fails without editing: the fix belongs in the project's own issue-bound worktree and change request.
async function requireEnvIgnored(options: StandardsOptions): Promise<void> {
  const required = [...ignoredEnvProbes, ...(options.project.envFiles ?? []).map(({ destination }) => destination)];
  const ignored = await ignoredPaths(options, [...required, ...keptEnvProbes]);
  const problems = [
    ...required.filter((path) => !ignored.has(path)).map((path) => `${path} is not ignored`),
    ...keptEnvProbes.filter((path) => ignored.has(path)).map((path) => `${path} is ignored`),
  ];
  const tracked = (await commandOutput(options, "git", ["ls-files", "-z"])).split("\0").filter((path) => /(^|\/)(\.env(\.[^/]*)?|[^/]*\.env)$/.test(path));
  const trackedIgnored = tracked.length ? [...await ignoredPaths(options, tracked)] : [];
  if (trackedIgnored.length) problems.push(`tracked env files (left tracked; untrack only with the owner's approval): ${trackedIgnored.join(", ")}`);
  if (problems.length) throw new Error(`.env files must be ignored at any depth: ${problems.join("; ")}. Add ${envIgnoreLines.map((line) => `"${line}"`).join(", ")} to .gitignore through the project's issue-bound worktree and change request`);
}

// Fails without editing, like requireEnvIgnored: a value in a references file moves to 1Password through the project's own change request.
async function requireReferencesOnly(options: StandardsOptions): Promise<void> {
  const paths = (await commandOutput(options, "git", ["ls-files", "-z"])).split("\0").filter((path) => path && posix.basename(path) === referencesFileName);
  const violations = referencesFilesViolations(await Promise.all(paths.map(async (path) => ({ path, text: await readFile(join(options.path, path), "utf8") }))));
  if (violations.length) throw new Error(`${violations.join("; ")}. Move each value into the workload's 1Password vault and keep only its reference`);
}

export async function validateLocalStandards(options: StandardsOptions): Promise<{ status: "locally-validated"; fingerprint: string; optionalFailures: number; checks: number; warnings: string[] }> {
  const commands = checks(options.project);
  if (options.bootstrap) await requireBootstrap(options);
  await readFile(join(options.path, options.project.setupScript));
  await requireEnvIgnored(options);
  await requireReferencesOnly(options);
  if (options.bootstrap) await commandOutput(options, "bash", [options.project.setupScript, "bootstrap"]);
  const before = await snapshot(options);
  let optionalFailures = 0;
  for (const [index, command] of commands.entries()) {
    try {
      await commandOutput(options, command.command, command.args);
    } catch {
      if (command.required) throw new Error(`required local check ${index + 1} failed; verify executable, dependencies, and configured command locally`);
      optionalFailures += 1;
    }
  }
  if (await snapshot(options) !== before) throw new Error("checks changed repository content; use non-mutating checks and validate again");
  const warnings = options.bootstrap ? [] : await storybookWarnings(options); // Storybook follows the first UI, not the scaffold.
  return { status: "locally-validated", fingerprint: before, optionalFailures: optionalFailures + warnings.length, checks: commands.length, warnings };
}

export async function publishBootstrap(options: StandardsOptions): Promise<void> {
  options = { ...options, bootstrap: true };
  const head = (await commandOutput(options, "git", ["rev-parse", "--verify", "HEAD"])).trim();
  const validation = await validateLocalStandards(options); // Never consume saved success evidence.
  if ((await commandOutput(options, "git", ["status", "--porcelain", "--untracked-files=all"])).trim()) throw new Error("commit the reviewed scaffold before initial publication");
  const remote = (await commandOutput(options, "git", ["remote", "get-url", "origin"])).trim();
  if (remote !== options.project.remote) throw new Error("origin does not match the registered planned remote");
  const refs = await commandOutput(options, "git", ["ls-remote", "origin"]);
  if (refs.trim()) throw new Error("remote already has refs; bootstrap publication is closed, use normal issue/worktree workflow");
  const diff = await commandOutput(options, "git", ["show", "--format=", "--root", "--binary", "--unified=0", head]);
  if (findSensitiveContent(diff).length) throw new Error("sensitive content detected; inspect the initial commit locally");
  if (await snapshot(options) !== validation.fingerprint) throw new Error("repository changed after validation; validate again");
  await requireBootstrap(options);
  if ((await commandOutput(options, "git", ["rev-parse", "--verify", "HEAD"])).trim() !== head) throw new Error("commit changed after validation; validate again");
  await commandOutput(options, "git", ["push", "origin", `${head}:refs/heads/${options.project.defaultBranch}`]);
}

export interface RemoteStandardsResult {
  status: "remotely-enforced" | "blocked" | "unsupported";
  reason: string;
  nextAction: string;
}

export async function verifyRemoteStandards(project: ProjectDefinition, run: SetupCommandRunner = runStandardsCommand): Promise<RemoteStandardsResult> {
  const repository = project.issueTracker.repository;
  if (project.issueTracker.type !== "github" || !repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    return { status: "unsupported", reason: "only GitHub repository enforcement is supported", nextAction: "select a supported provider onboarding path" };
  }
  if (![ `https://github.com/${repository}.git`, `https://github.com/${repository}`, `git@github.com:${repository}.git` ].includes(project.remote)) {
    return { status: "blocked", reason: "remote and tracker repository identities differ", nextAction: "verify the registered remote and tracker before onboarding" };
  }
  const blocked = (reason: string, nextAction: string): RemoteStandardsResult => ({ status: "blocked", reason, nextAction });
  const api = async (endpoint: string): Promise<any> => {
    const result = await run("gh", ["api", `repos/${repository}/${endpoint}`], { cwd: process.cwd(), env: process.env });
    if (result.code !== 0) throw new Error("provider read failed; verify repository access, Actions read access, and branch-protection read permissions");
    return JSON.parse(result.stdout);
  };
  try {
    const branch = await api(`branches/${encodeURIComponent(project.defaultBranch)}`);
    const sha = branch.commit?.sha;
    if (typeof sha !== "string" || !/^[a-f0-9]{40,64}$/.test(sha)) return blocked("integration branch has no verified commit", "publish the validated initial scaffold");
    const file = await api(`contents/${standardsWorkflowPath}?ref=${sha}`);
    if (file.encoding !== "base64" || Buffer.from(file.content ?? "", "base64").toString("utf8") !== projectStandardsWorkflow(project)) {
      return blocked("remote CI does not match the project-owned check contract", "review and install the generated standards workflow; preserve existing workflows");
    }
    const runs = await api(`actions/workflows/standards.yml/runs?head_sha=${sha}&branch=${encodeURIComponent(project.defaultBranch)}&event=push&per_page=1`);
    const latest = runs.workflow_runs?.[0];
    if (!latest || latest.head_sha !== sha || latest.status !== "completed" || latest.conclusion !== "success") return blocked("CI has not succeeded for the current integration commit", "wait for or repair the integration-branch standards run");
    const jobs = await api(`actions/runs/${latest.id}/jobs?per_page=100`);
    const job = jobs.jobs?.find((entry: any) => entry.name === standardsCheckName);
    const succeeded = (name: string) => job.steps?.some((step: any) => step.name === name && step.conclusion === "success");
    if (!job || job.conclusion !== "success" || !succeeded(referencesCheckName) || !checks(project).every((check, index) => !check.required || succeeded(`Check ${index + 1}`))) {
      return blocked("required CI steps did not succeed", "repair skipped or failed project checks");
    }
    const protection = await api(`branches/${encodeURIComponent(project.defaultBranch)}/protection`);
    const required = protection.required_status_checks;
    if (!required?.strict || !protection.enforce_admins?.enabled || !required.contexts?.includes(standardsCheckName)) {
      return blocked("integration branch does not enforce the standards check", "complete Terraform coverage/state setup, apply approved protection, then verify again");
    }
    if ((await api(`branches/${encodeURIComponent(project.defaultBranch)}`)).commit?.sha !== sha) return blocked("integration branch changed during verification", "run remote verification again for the new commit");
    return { status: "remotely-enforced", reason: "current integration CI and required branch checks verified", nextAction: "use normal issue-bound session and worktree workflow" };
  } catch {
    return blocked("provider verification unavailable or denied; no enforcement verified", "verify repository/Actions/protection read permissions and service availability; a 404 can mean missing protection or inaccessible resources");
  }
}

async function git(path: string, run: SetupCommandRunner, args: string[]): Promise<string> {
  const result = await run("git", args, { cwd: path, env: process.env });
  if (result.code !== 0) throw new Error(`git ${args[0]} failed; verify the worktree, branch, and origin access`);
  return result.stdout.trim();
}

// Runs `validate` fresh on a clean committed HEAD, pushes it, then records the pass as a commit status CI can read.
export async function attestLocalGates(options: { path: string; defaultBranch: string; validate: () => Promise<number>; run?: SetupCommandRunner }): Promise<{ sha: string; checks: number }> {
  const run = options.run ?? runStandardsCommand;
  const clean = async () => { if (await git(options.path, run, ["status", "--porcelain", "--untracked-files=all"])) throw new Error("commit or remove every change before attesting; the proof covers only the committed tree"); };
  const branch = await git(options.path, run, ["symbolic-ref", "--short", "HEAD"]);
  if (branch === options.defaultBranch) throw new Error("attest a feature branch; pushes to the default branch always run every check");
  const repository = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(await git(options.path, run, ["remote", "get-url", "origin"]))?.[1];
  if (!repository) throw new Error("origin is not a GitHub repository; local attestation supports GitHub only");
  await clean();
  const sha = await git(options.path, run, ["rev-parse", "--verify", "HEAD"]);
  const checks = await options.validate(); // Never consume saved success evidence.
  await clean();
  if (await git(options.path, run, ["rev-parse", "--verify", "HEAD"]) !== sha) throw new Error("commit changed during validation; attest again");
  await git(options.path, run, ["push", "origin", `${sha}:refs/heads/${branch}`]);
  const status = await run("gh", ["api", "--method", "POST", `repos/${repository}/statuses/${sha}`, "-f", "state=success", "-f", `context=${localStandardsContext}`, "-f", `description=${checks} checks passed locally`], { cwd: options.path, env: process.env });
  if (status.code !== 0) throw new Error("pushed, but the commit status could not be posted; CI will run every check");
  return { sha, checks };
}

// The harness's own checks that `Harness quality` may skip; sensitive-content scanning is never listed here.
export const harnessLocalGates: string[][] = [["pnpm", "test"], ["pnpm", "typecheck"], ["pnpm", "build"], ["pnpm", "check:docs"], ["pnpm", "capabilities", "check"]];
