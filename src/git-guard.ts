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
// A command that runs inside a word, as `$(...)` or backticks; the word keeps its literal text.
export interface Substitution { substitution: string }
type Token = string | typeof separator | typeof redirect | Substitution;

const heredocPattern = /^<<-?\s*(['"]?)([A-Za-z0-9_]+)\1/;

// Index just past a heredoc whose body starts at `bodyStart`.
function heredocEnd(command: string, bodyStart: number, delimiter: string): number {
  const lines = command.slice(bodyStart).split("\n");
  const close = lines.findIndex((line) => line.trim() === delimiter);
  return close === -1 ? command.length : bodyStart + lines.slice(0, close + 1).join("\n").length;
}

// Index of the double quote that closes a string whose content starts at `index`.
function doubleQuoteEnd(command: string, index: number): number {
  for (; index < command.length && command[index] !== '"'; index++) {
    if (command[index] === "\\") index++;
    else index = expansionAt(command, index)?.end ?? index;
  }
  return Math.min(index, command.length);
}

// Index of the parenthesis that closes a `$(` whose content starts at `start`.
function substitutionEnd(command: string, start: number): number {
  let depth = 1;
  let heredoc: string | undefined;
  for (let index = start; index < command.length; index++) {
    const char = command[index]!;
    const expansion = expansionAt(command, index);
    if (expansion) index = expansion.end;
    else if (char === "\\") index++;
    else if (char === "'") { const end = command.indexOf(char, index + 1); index = end === -1 ? command.length : end; }
    else if (char === '"') index = doubleQuoteEnd(command, index + 1);
    else if (char === "#" && /[\s;&|(]/.test(command[index - 1]!)) while (index + 1 < command.length && command[index + 1] !== "\n") index++;
    else if (command.startsWith("<<<", index)) index += 2;
    else if (command.startsWith("<<", index)) {
      const match = heredocPattern.exec(command.slice(index));
      heredoc = match?.[2] ?? heredoc;
      index += (match?.[0].length ?? 2) - 1;
    } else if (char === "\n" && heredoc !== undefined) {
      index = heredocEnd(command, index + 1, heredoc) - 1;
      heredoc = undefined;
    } else if (char === "(") depth++;
    else if (char === ")" && --depth === 0) return index;
  }
  return command.length;
}

// The expansion that starts at `index`: its last character, and the command it runs unless it is arithmetic.
function expansionAt(command: string, index: number): { end: number; body?: string } | undefined {
  if (command[index] === "`") {
    let end = index + 1;
    while (end < command.length && command[end] !== "`") end += command[end] === "\\" ? 2 : 1;
    return { end, body: command.slice(index + 1, end).replace(/\\([$`\\])/g, "$1") };
  }
  if (!command.startsWith("$(", index)) return undefined;
  if (command.startsWith("$((", index)) {
    const close = command.indexOf("))", index);
    return { end: close === -1 ? command.length : close + 1 };
  }
  const end = substitutionEnd(command, index + 2);
  return { end, body: command.slice(index + 2, end) };
}

// Splits a shell command into words, command separators and the commands substituted
// into words, honoring quotes and skipping heredoc bodies and (unless keepRedirects)
// redirections. Not a full shell parser.
// shortcut: misses substitutions in heredoc bodies and commands passed as strings, such as `bash -c`; add them if agents push that way.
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
  // Adds an expansion's literal text to the word and returns its last index.
  const expand = (index: number, { end, body }: { end: number; body?: string }) => {
    word = (word ?? "") + command.slice(index, end + 1);
    if (body) tokens.push({ substitution: body });
    return end;
  };
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!;
    const expansion = expansionAt(command, index);
    if (expansion) {
      index = expand(index, expansion);
    } else if (char === "'") {
      const end = command.indexOf(char, index + 1);
      const stop = end === -1 ? command.length : end;
      word = (word ?? "") + command.slice(index + 1, stop);
      index = stop;
    } else if (char === '"') {
      word ??= "";
      for (index++; index < command.length && command[index] !== '"'; index++) {
        const inner = expansionAt(command, index);
        if (inner) index = expand(index, inner);
        else if (command[index] === "\\" && /[$`"\\\n]/.test(command[index + 1] ?? "")) word += command[++index] === "\n" ? "" : command[index];
        else word += command[index];
      }
    } else if (char === "\\" && command[index + 1] === "\n") {
      index++;
    } else if (char === "\\" && index + 1 < command.length) {
      word = (word ?? "") + command[++index];
    } else if (char === "#" && word === undefined) {
      // A comment runs to the end of the line; the newline still separates commands.
      while (index + 1 < command.length && command[index + 1] !== "\n") index++;
    } else if (command.startsWith("<<", index) && command[index + 2] !== "<") {
      flush();
      const heredoc = new RegExp(`${heredocPattern.source}([^\\n]*)\\n?`).exec(command.slice(index));
      if (!heredoc) { index++; continue; }
      // The rest of the heredoc's first line, such as `> file` or `| cmd`, still belongs to the command.
      tokens.push(...tokenizeCommand(heredoc[3]!, keepRedirects));
      index = heredocEnd(command, index + heredoc[0].length, heredoc[2]!);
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

// Shell keywords and programs that run the command after them, with their options that take a value.
const wrappers: Record<string, string[]> = {
  "{": [], "!": [], if: [], then: [], elif: [], else: [], while: [], until: [], do: [],
  command: [], builtin: [], exec: ["-a"], nohup: [], time: ["-f", "-o"],
  sudo: ["-u", "-g", "-h", "-p", "-C"], env: ["-u", "-C"], nice: ["-n"], timeout: ["-s", "-k"],
};

function withoutWrappers(segment: string[]): string[] {
  let words = segment;
  for (;;) {
    if (words[0] !== undefined && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) { words = words.slice(1); continue; }
    const name = words[0];
    if (name === undefined || !Object.hasOwn(wrappers, name)) return words;
    let start = 1;
    while (words[start]?.startsWith("-")) start += wrappers[name]!.includes(words[start]!) ? 2 : 1;
    words = words.slice(name === "timeout" ? start + 1 : start);
  }
}

// The shell expands a leading ~ before the program sees the path.
const expandHome = (path: string): string => path.replace(/^~(?=\/|$)/, homedir());

// Yields each simple command's words, without leading variable assignments and
// wrappers, with the directory it runs in after any preceding `cd`. Substituted
// commands come before the command that uses them, and their `cd` stays their own.
function* commandSegments(command: string, cwd: string): Generator<{ words: string[]; directory: string }> {
  const segments: { words: string[]; substitutions: string[] }[] = [{ words: [], substitutions: [] }];
  for (const token of tokenizeCommand(command)) {
    if (token === separator) segments.push({ words: [], substitutions: [] });
    else if (typeof token === "string") segments.at(-1)!.words.push(token);
    else if (typeof token === "object") segments.at(-1)!.substitutions.push(token.substitution);
  }
  let directory = cwd;
  for (const segment of segments) {
    for (const substitution of segment.substitutions) yield* commandSegments(substitution, directory);
    const words = withoutWrappers(segment.words);
    if (!words.length) continue;
    if (words[0] === "cd" && words[1]) directory = resolve(directory, expandHome(words[1]));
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
    if (option === "-C" && words[index + 1]) repository = resolve(repository, expandHome(words[index + 1]!));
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
  /** Protected branch a refspec names, or the option or refspec that pushes every branch. */
  target?: string;
  /** Branch an earlier command checks out; `certain` is false when `git checkout <name>` may name a file. */
  checkedOut?: { name: string; certain: boolean };
  /** No refspec, or HEAD: the checked-out branch decides. */
  pushesCurrentBranch: boolean;
}

// The branch a `git switch` or `git checkout` leaves checked out, or undefined when it changes none.
function checkedOutBranch(subcommand: string, args: string[]): PushInvocation["checkedOut"] {
  if (args.includes("--")) return undefined;
  const create = args.findIndex((arg) => /^(?:-[bBcC]|--create|--force-create|--orphan)$/.test(arg));
  if (create !== -1) return args[create + 1] ? { name: args[create + 1]!, certain: true } : undefined;
  const names = args.filter((arg) => arg === "-" || !arg.startsWith("-"));
  if (names.length !== 1) return undefined;
  return names[0] === "-" ? { name: "@{-1}", certain: false } : { name: names[0]!, certain: subcommand === "switch" };
}

// Whether a push destination, possibly a wildcard, covers a branch. An empty one (`:`) pushes every matching branch.
function covers(destination: string, branch: string): boolean {
  return destination === "" || new RegExp(`^${destination.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(branch);
}

// Best-effort parse of each `git push` a Bash command runs.
export function parsePushInvocations(command: string, cwd: string): PushInvocation[] {
  const pushes: PushInvocation[] = [];
  const checkedOut = new Map<string, PushInvocation["checkedOut"]>();
  for (const { words, directory } of commandSegments(command, cwd)) {
    const git = gitSubcommand(words, directory);
    if (git?.subcommand === "switch" || git?.subcommand === "checkout") {
      const branch = checkedOutBranch(git.subcommand, git.args);
      if (branch) checkedOut.set(git.repository, branch);
    }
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
    const destinations = refspecs.map((refspec) => refspec.replace(/^\+/, "").split(":").at(-1)!.replace(/^(?:refs\/)?heads\//, ""));
    const hit = destinations.findIndex((destination) => protectedBranches.some((branch) => covers(destination, branch)));
    if (hit !== -1) target ??= protectedBranches.includes(destinations[hit]!) ? destinations[hit]! : refspecs[hit]!;
    const branch = checkedOut.get(git.repository);
    // A shell expression such as "$(git branch --show-current)" is judged like HEAD.
    const pushesCurrentBranch = (refspecs.length === 0 && !git.args.includes("--tags")) || destinations.some((destination) => destination === "HEAD" || destination === "@" || destination.includes("$"));
    pushes.push({ directory: git.repository, ...(target !== undefined ? { target } : {}), ...(branch ? { checkedOut: branch } : {}), pushesCurrentBranch });
  }
  return pushes;
}

export function pushGuardViolation(push: PushInvocation, branch: string | undefined): string | undefined {
  const target = push.target ?? (push.pushesCurrentBranch && branch && protectedBranches.includes(branch) ? branch : undefined);
  return target && `git push would update ${protectedBranches.includes(target) ? target : `every branch (${target})`}; push a feature branch and open a change request`;
}

// Issue labels that `gh issue create` may start from: intake, or a readiness state the user approved in chat.
const entryLabels = ["needs-triage", "ready-for-agent", "ready-for-human", "ready-for-planning"];

export const issueLabelGuidance = "gh issue create needs a workflow label: --label needs-triage, or a ready label once the user approved its scope and acceptance criteria";

/** Lowercase `owner/name` from a slug, `gh --repo` value or remote URL. */
export function repositorySlug(reference: string): string {
  return reference.trim().replace(/\.git$/, "").split(/[/:]/).slice(-2).join("/").toLowerCase();
}

/** Each `gh issue create` in a Bash command that sets no workflow label, with the repository it names. */
export function unlabeledIssueCreations(command: string, cwd: string): { directory: string; repository?: string }[] {
  const creations: { directory: string; repository?: string }[] = [];
  for (const { words, directory } of commandSegments(command, cwd)) {
    if (words[0] !== "gh" || words.includes("--web") || words.includes("--help")) continue;
    const issue = words.indexOf("issue");
    if (issue === -1 || !["create", "new"].includes(words[issue + 1]!)) continue;
    const values = (long: string, short: string) => words.flatMap((word, index) => {
      if (word === long || word === short) return words[index + 1] ?? [];
      return word.startsWith(`${long}=`) ? word.slice(long.length + 1) : /^-[^-]/.test(word) && word.startsWith(short) ? word.slice(2).replace(/^=/, "") : [];
    });
    if (values("--label", "-l").some((value) => value.split(",").some((label) => entryLabels.includes(label.trim())))) continue;
    const repository = values("--repo", "-R").at(-1);
    creations.push({ directory, ...(repository ? { repository } : {}) });
  }
  return creations;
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
      else bodies.push({ file: value === "-" ? value : resolve(directory, expandHome(value)) });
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
