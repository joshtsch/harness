#!/usr/bin/env tsx
import { secretValueGuardMessage, secretValueKinds, writtenTexts } from "../src/secret-values.js";

// Claude Code PreToolUse check behind scripts/claude-hooks/secret-value-guard.mjs. Exit 2 blocks the call.
let input = "";
for await (const chunk of process.stdin) input += chunk;
const { tool_name: tool, tool_input: toolInput = {} } = JSON.parse(input || "{}") as { tool_name?: string; tool_input?: Record<string, unknown> };
const kinds = [...new Set(writtenTexts(toolInput).flatMap(secretValueKinds))];
if (kinds.length > 0) {
  const file = typeof toolInput.file_path === "string" ? toolInput.file_path : typeof toolInput.notebook_path === "string" ? toolInput.notebook_path : undefined;
  console.error(secretValueGuardMessage(kinds, tool === "Bash" ? "a shell command" : file ? `\`${file}\`` : "a file"));
  process.exit(2);
}
