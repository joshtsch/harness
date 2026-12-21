// Claude Code PreToolUse hook for Edit, Write, NotebookEdit and Bash. Blocks a call that would put a
// literal secret value in a file or a shell command: values live in 1Password (ADR-0021). It runs on
// every such call, so it loads the TypeScript check only when the written text matches a cheap prefilter.
// shortcut: matches written text, not file content after the edit, so a secret assembled across edits
// or copied by a command (`cp`, a script) gets through; the commit guard and CI are the backstops.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

let input = "";
for await (const chunk of process.stdin) input += chunk;
let toolInput;
try {
  toolInput = JSON.parse(input || "{}").tool_input ?? {};
} catch {
  console.error("Harness secret value guard could not read the tool call; retry it.");
  process.exit(2);
}
const edits = Array.isArray(toolInput.edits) ? toolInput.edits.map((edit) => edit?.new_string) : [];
const texts = [toolInput.content, toolInput.new_string, toolInput.new_source, toolInput.command, ...edits].filter((text) => typeof text === "string");
// Every pattern in src/secret-values.ts needs one of these words or prefixes.
const prefilter = /PRIVATE KEY|sb_secret_|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|sk-|eyJ|key|secret|token|passw/i;
if (!texts.some((text) => prefilter.test(text))) process.exit(0);

const root = resolve(import.meta.dirname, "../..");
const result = spawnSync(process.execPath, ["--import", "tsx", resolve(root, "scripts/secret-value-guard.ts")], { cwd: root, input, stdio: ["pipe", "inherit", "inherit"] });
if (result.status === 0 || result.status === 2) process.exit(result.status);
// Exit 2 so a guard that cannot run blocks the call instead of failing open.
console.error("Harness secret value guard could not run; run pnpm install in the harness, then retry.");
process.exit(2);
