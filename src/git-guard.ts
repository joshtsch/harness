import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { posix, resolve } from "node:path";
import { markdownViolations } from "./markdown-policy.js";
import { findSensitiveContent, findSensitiveText } from "./sensitive-content.js";
import { badRuntimeReferenceLines } from "./workload-secrets.js";

export interface CommitInvocation {
  directory: string;
  stagesChanges: boolean;
}

export const separator = Symbol("separator");
// Precedes a redirection target when tokenizeCommand keeps redirections.
export const redirect = Symbol("redirect");
type Token = string | typeof separator | typeof redirect;

// Splits a shell command into words and command separators, honoring quotes and
// skipping heredoc bodies and (unless keepRedirects) redirections. Not a full shell parser.
export function tokenizeCommand(command: string, keepRedirects = false): Token[] {
  const tokens: Token[] = [];
  let word: string | undefined;
  let skipNext = false;
  const flush = () => {
    if (word === undefined) return;
    if (skipNext) skipNext = false;
    else tokens.push(word);
    word = undefined;
  };
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!;
    if (char === "'" || char === '"') {
      const end = command.indexOf(char, index + 1);
      const stop = end === -1 ? command.length : end;
      word = (word ?? "") + command.slice(index + 1, stop);
      index = stop;
    } else if (char === "\\" && index + 1 < command.length) {
      word = (word ?? "") + command[++index];
    } else if (command.startsWith("<<", index) && command[index + 2] !== "<") {
      flush();
      const heredoc = /^<<-?\s*(['"]?)([A-Za-z0-9_]+)\1([^\n]*)\n?/.exec(command.slice(index));
      if (!heredoc) { index++; continue; }
      // The rest of the heredoc's first line, such as `> file` or `| cmd`, still belongs to the command.
      tokens.push(...tokenizeCommand(heredoc[3]!, keepRedirects));
      const bodyStart = index + heredoc[0].length;
      const lines = command.slice(bodyStart).split("\n");
      const close = lines.findIndex((line) => line.trim() === heredoc[2]);
      index = close === -1 ? command.length : bodyStart + lines.slice(0, close + 1).join("\n").length;
      tokens.push(separator);
    } else if (char === "<" || char === ">") {
      if (word !== undefined && /^\d+$/.test(word)) word = undefined;
      flush();
      while (/[<>&]/.test(command[index + 1] ?? "")) index++;
      if (/\d/.test(command[index + 1] ?? "") && command[index] === "&") index++;
      else if (keepRedirects && char === ">") tokens.push(redirect);
      else skipNext = true;
    } else if (/[;&|()\n]/.test(char)) {
      flush();
      tokens.push(separator);
    } else if (/\s/.test(char)) {
      flush();
    } else {
      word = (word ?? "") + char;
    }
  }
  flush();
  return tokens;
}

const gitValueOptions = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
const commitValueOptions = new Set(["-m", "--message", "-F", "--file", "-C", "--reuse-message", "-c", "--reedit-message", "--author", "--date", "--fixup", "--squash", "--cleanup", "-t", "--template", "--trailer"]);
const commitStagingOptions = new Set(["-a", "--all", "-i", "--include", "-o", "--only", "--pathspec-from-file"]);

// Returns true when the commit arguments commit content outside the current index.
function commitStages(args: string[]): boolean {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "--") return index + 1 < args.length;
    const name = arg.split("=")[0]!;
    if (commitStagingOptions.has(name)) return true;
    if (arg.startsWith("--")) {
      if (!arg.includes("=") && commitValueOptions.has(arg)) index++;
    } else if (arg.startsWith("-") && arg.length > 1) {
      for (let position = 1; position < arg.length; position++) {
        const flag = arg[position]!;
        if ("aio".includes(flag)) return true;
        if ("mFCct".includes(flag)) {
          if (position === arg.length - 1) index++;
          break;
        }
      }
    } else {
      return true;
    }
  }
  return false;
}

// Yields each simple command's words, without leading variable assignments and
// wrappers, with the directory it runs in after any preceding `cd`.
function* commandSegments(command: string, cwd: string): Generator<{ words: string[]; directory: string }> {
  const segments: string[][] = [[]];
  for (const token of tokenizeCommand(command)) {
    if (token === separator) segments.push([]);
    else if (typeof token === "string") segments.at(-1)!.push(token);
  }
  let directory = cwd;
  for (const segment of segments) {
    const start = segment.findIndex((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) && word !== "sudo" && word !== "command");
    if (start === -1) continue;
    const words = segment.slice(start);
    if (words[0] === "cd" && words[1]) directory = resolve(directory, words[1]);
    else yield { words, directory };
  }
}

// Resolves a `git` segment's repository, subcommand and remaining arguments.
function gitSubcommand(words: string[], directory: string): { repository: string; subcommand: string | undefined; args: string[] } | undefined {
  if (words[0] !== "git") return undefined;
  let repository = directory;
  let index = 1;
  for (; index < words.length && words[index]!.startsWith("-"); index++) {
    const option = words[index]!;
    if (!gitValueOptions.has(option)) continue;
    if (option === "-C" && words[index + 1]) repository = resolve(repository, words[index + 1]!);
    index++;
  }
  return { repository, subcommand: words[index], args: words.slice(index + 1) };
}

// Best-effort parse of the repository a Bash command commits in. Returns
// undefined when the command runs no `git commit`.
export function parseCommitInvocation(command: string, cwd: string): CommitInvocation | undefined {
  let staged = false;
  for (const { words, directory } of commandSegments(command, cwd)) {
    const git = gitSubcommand(words, directory);
    if (!git) continue;
    if (["add", "rm", "mv"].includes(git.subcommand!)) staged = true;
    if (git.subcommand === "commit") return { directory: git.repository, stagesChanges: staged || commitStages(git.args) };
  }
  return undefined;
}

const pushValueOptions = new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);
const protectedBranches = ["main", "master"];

export interface PushInvocation {
  directory: string;
  /** Protected branch a refspec names, or an option that pushes every branch. */
  target?: string;
  /** No refspec, or HEAD: the checked-out branch decides. */
  pushesCurrentBranch: boolean;
}

// Best-effort parse of each `git push` a Bash command runs.
export function parsePushInvocations(command: string, cwd: string): PushInvocation[] {
  const pushes: PushInvocation[] = [];
  for (const { words, directory } of commandSegments(command, cwd)) {
    const git = gitSubcommand(words, directory);
    if (git?.subcommand !== "push") continue;
    const positional: string[] = [];
    let target: string | undefined;
    for (let index = 0; index < git.args.length; index++) {
      const arg = git.args[index]!;
      if (arg === "--all" || arg === "--branches" || arg === "--mirror") target = arg;
      else if (pushValueOptions.has(arg)) index++;
      else if (!arg.startsWith("-")) positional.push(arg);
    }
    const refspecs = positional.slice(1).filter((refspec) => refspec !== "tag");
    const destinations = refspecs.map((refspec) => refspec.replace(/^\+/, "").split(":").at(-1)!.replace(/^refs\/heads\//, ""));
    target ??= destinations.find((destination) => protectedBranches.includes(destination));
    pushes.push({ directory: git.repository, ...(target ? { target } : {}), pushesCurrentBranch: (refspecs.length === 0 && !git.args.includes("--tags")) || destinations.some((destination) => destination === "HEAD" || destination === "@") });
  }
  return pushes;
}

export function pushGuardViolation(push: PushInvocation, branch: string | undefined): string | undefined {
  const target = push.target ?? (push.pushesCurrentBranch && branch && protectedBranches.includes(branch) ? branch : undefined);
  return target && `git push would update ${target.startsWith("--") ? `every branch (${target})` : target}; push a feature branch and open a change request`;
}

// Issue labels that `gh issue create` may start from: intake, or a readiness state the user approved in chat.
const entryLabels = ["needs-triage", "ready-for-agent", "ready-for-human", "ready-for-planning"];

/** Why each `gh issue create` in a Bash command would file an issue without a workflow state. */
export function issueCreationViolations(command: string, cwd: string): string[] {
  const violations: string[] = [];
  for (const { words } of commandSegments(command, cwd)) {
    if (words[0] !== "gh" || words.includes("--web") || words.includes("--help")) continue;
    const issue = words.indexOf("issue");
    if (issue === -1 || !["create", "new"].includes(words[issue + 1]!)) continue;
    const labels = words.flatMap((word, index) => {
      const inline = /^(?:--label=|-l=?)(.+)$/s.exec(word)?.[1];
      return (inline ?? (word === "--label" || word === "-l" ? words[index + 1] ?? "" : "")).split(",");
    }).map((label) => label.trim());
    if (!labels.some((label) => entryLabels.includes(label))) violations.push(`gh issue create needs a workflow label: --label needs-triage, or a ready label once the user approved its scope and acceptance criteria`);
  }
  return violations;
}

// A `.env.op` references file (ADR-0021) is committed only when its staged content passes `referencesFileViolation`.
export const referencesFileName = ".env.op";

export function forbiddenStagedPath(path: string): boolean {
  const name = posix.basename(path);
  if (name === "projects.local.yml") return true;
  return name.endsWith(".env") || (name.startsWith(".env.") && name !== ".env.example" && name !== referencesFileName);
}

/** Why a staged `.env.op` may not be committed, naming line numbers only since a bad line may be a pasted value; undefined when every line is blank or a runtime reference. */
export function referencesFileViolation(path: string, stagedText: string | undefined): string | undefined {
  if (stagedText === undefined) return `${path}: cannot read its staged content; unstage it`;
  const bad = badRuntimeReferenceLines(stagedText);
  if (bad.length > 0) return `${path} may hold only blank lines and NAME=op://<vault>/runtime/NAME references; fix line ${bad.join(", ")} or unstage it`;
  return undefined;
}

export function commitGuardViolations(input: { branch: string | undefined; stagedPaths: string[]; stagedDiff: string; stagesChanges: boolean; whitespaceErrors?: string; stagedReferences?: Record<string, string | undefined> }): string[] {
  const violations: string[] = [];
  if (input.stagesChanges) violations.push("stage changes in a separate command, then commit without paths or -a/-i/-o, so the guard checks exactly what is committed");
  if (input.branch === "main" || input.branch === "master") violations.push(`commits on ${input.branch} are not allowed; create a feature branch`);
  for (const path of input.stagedPaths.filter(forbiddenStagedPath)) violations.push(`${path} must never be committed; unstage it`);
  for (const path of input.stagedPaths.filter((path) => posix.basename(path) === referencesFileName)) {
    const violation = referencesFileViolation(path, input.stagedReferences?.[path]);
    if (violation) violations.push(violation);
  }
  if (input.whitespaceErrors) violations.push(`git diff --cached --check failed; fix and restage:\n${input.whitespaceErrors.trim().split("\n").slice(0, 10).join("\n")}`);
  for (const finding of findSensitiveContent(input.stagedDiff)) violations.push(`likely ${finding.kind} in the staged diff; inspect it locally and remove it`);
  return [...new Set(violations)];
}

export interface ChangeRequestCreation {
  directory: string;
  repository?: string;
  base?: string;
  head?: string;
}

const creationOptions: Record<string, "repository" | "base" | "head"> = { "-R": "repository", "--repo": "repository", "-B": "base", "--base": "base", "-H": "head", "--head": "head" };
const creationValueOptions = new Set(["-t", "--title", "-b", "--body", "-F", "--body-file", "-a", "--assignee", "-l", "--label", "-m", "--milestone", "-p", "--project", "-r", "--reviewer", "-T", "--template", "--recover"]);

// Best-effort parse of each `gh pr create` a Bash command runs.
// shortcut: `gh pr edit --base`, the API and the web page are not checked; add them if agents start using them to skip the stack.
export function parseChangeRequestCreations(command: string, cwd: string): ChangeRequestCreation[] {
  const creations: ChangeRequestCreation[] = [];
  for (const { words, directory } of commandSegments(command, cwd)) {
    if (words[0] !== "gh") continue;
    const creation: ChangeRequestCreation = { directory };
    const positional: string[] = [];
    for (let index = 1; index < words.length; index++) {
      // Splits `--base=main`, `-B=main` and `-Bmain` into a name and its value.
      const [, name, inline] = /^(--[^=]+|-[RBH](?==?.)|[^=]+)(?:=?(.+))?$/s.exec(words[index]!) ?? ["", words[index]!, undefined];
      const option = creationOptions[name!];
      if (option) creation[option] = inline ?? words[++index];
      else if (creationValueOptions.has(name!) && inline === undefined) index++;
      else if (!name!.startsWith("-")) positional.push(name!);
    }
    if (positional[0] === "pr" && ["create", "new"].includes(positional[1]!)) creations.push(creation);
  }
  return creations;
}

// A body that `gh issue|pr create|edit|comment` would publish: inline text, or a file path ("-" is standard input).
export type PublishBody = { text: string } | { file: string };

// Best-effort parse of the issue and change-request bodies a Bash command publishes.
// shortcut: inline bodies built by command substitution are checked as literal text; save them to a --body-file instead.
export function parsePublishBodies(command: string, cwd: string): PublishBody[] {
  const bodies: PublishBody[] = [];
  for (const { words, directory } of commandSegments(command, cwd)) {
    if (words[0] !== "gh") continue;
    // Skip global flags such as `-R owner/repo` before the subcommand.
    let start = 1;
    while (words[start]?.startsWith("-")) start += words[start] === "-R" || words[start] === "--repo" ? 2 : 1;
    if (!["issue", "pr"].includes(words[start]!) || !["create", "edit", "comment"].includes(words[start + 1]!)) continue;
    for (let index = start + 2; index < words.length; index++) {
      const [name, inline] = words[index]!.split(/=(.*)/s, 2) as [string, string | undefined];
      const value = inline ?? words[index + 1];
      if (value === undefined || !["--body", "-b", "--body-file", "-F"].includes(name)) continue;
      if (inline === undefined) index++;
      if (name === "--body" || name === "-b") bodies.push({ text: value });
      // The shell expands a leading ~ before gh sees the path.
      else bodies.push({ file: value === "-" ? value : resolve(directory, value.replace(/^~(?=\/|$)/, homedir())) });
    }
  }
  return bodies;
}

export function publishGuardViolations(label: string, body: string): string[] {
  return [
    ...markdownViolations(body).map(({ line, message }) => `${label}:${line}: ${message}`),
    ...findSensitiveText(body).map((finding) => `likely ${finding.kind} in ${label}; remove it before publishing`),
  ];
}

// Checks one publication body. A body gh would read from standard input or from a
// file the guard cannot read is blocked, so nothing is published unchecked.
export async function publishBodyViolations(body: PublishBody): Promise<string[]> {
  if ("text" in body) return publishGuardViolations("the inline body", body.text);
  if (body.file === "-") return ["the body comes from standard input; save it to a file and pass --body-file <path>"];
  const text = await readFile(body.file, "utf8").catch(() => undefined);
  return text === undefined ? [`cannot read ${body.file}; check the --body-file path`] : publishGuardViolations(body.file, text);
}
