import { privateKeyPattern, tokenPattern } from "./sensitive-content.js";

export type SecretValueKind = "private key" | "provider token" | "literal credential";

// A key, secret, token or password assigned a literal of 16+ characters. The value's character set excludes
// `.`, `:`, `$`, `{` and quotes, so references (op://…, ${VAR}, $VAR) and variable reads (process.env.X,
// os.environ[...]) never match. A value needs a letter and a digit, and an all-caps name such as
// GITHUB_TOKEN_2024 is a variable name, not a value.
const literalCredential = /(?:api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|secret|token|password|passwd)["']?\s*[:=]\s*["'`]?([A-Za-z0-9_+/=-]{16,})/gi;

function literalValue(value: string): boolean {
  return /[A-Za-z]/.test(value) && /\d/.test(value) && !/^[A-Z0-9_]+$/.test(value);
}

/** The kinds of likely secret values in text an agent would write. Returns kinds only: a match is never echoed. */
export function secretValueKinds(text: string): SecretValueKind[] {
  const kinds = new Set<SecretValueKind>();
  for (const line of text.split("\n")) {
    if (privateKeyPattern.test(line)) kinds.add("private key");
    if (tokenPattern.test(line)) kinds.add("provider token");
    for (const match of line.matchAll(literalCredential)) if (literalValue(match[1]!)) kinds.add("literal credential");
  }
  return [...kinds];
}

/** The text a Claude Code tool call would write or run: new file content, replacement strings, notebook source, or a command. */
export function writtenTexts(toolInput: Record<string, unknown>): string[] {
  const edits = Array.isArray(toolInput.edits) ? toolInput.edits.map((edit) => (edit as { new_string?: unknown })?.new_string) : [];
  return [toolInput.content, toolInput.new_string, toolInput.new_source, toolInput.command, ...edits].filter((text): text is string => typeof text === "string");
}

export function secretValueGuardMessage(kinds: SecretValueKind[], target: string): string {
  return (
    `Harness secret value guard blocked this call: it would put a likely ${kinds.join(" and ")} in ${target}. ` +
    "Every secret originates in 1Password (ADR-0021): add a NAME=op://<vault>/runtime/NAME line to the project's .env.op, " +
    "ask the owner to set the value in the 1Password app, have code read the variable (such as process.env.NAME), and run it with " +
    "`pnpm secrets:run <project> -- <command>`. Never ask the owner for the value. For a test fixture, build the fake value from " +
    "joined fragments so no literal secret is written (see docs/agents/data-safety.md#rules)."
  );
}
