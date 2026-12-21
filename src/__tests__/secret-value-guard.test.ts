import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { secretValueKinds, writtenTexts } from "../secret-values.js";

// Fake values are joined from fragments so this file holds no literal secret.
const fake = {
  github: ["gh", "p_", "a1B2c3D4e5F6g7H8i9J0"].join(""),
  supabase: ["sb_", "secret_", "a1B2c3D4e5", "F6g7H8i9J0"].join(""),
  aws: ["AK", "IA", "ABCDEFGHIJ234567"].join(""),
  literal: ["q8Xv", "2LmP", "9tRw", "4ZkN"].join(""),
  key: ["-----BEGIN ", "OPENSSH PRIVATE KEY-----"].join(""),
};

const hook = resolve("scripts/claude-hooks/secret-value-guard.mjs");
const run = (tool_name: string, tool_input: Record<string, unknown>) =>
  spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name, tool_input }), encoding: "utf8" });

describe("secret value guard", () => {
  it.each([
    ["Write", { file_path: "app/.env.op", content: `API_TOKEN=${fake.github}\n` }],
    ["Write", { file_path: "src/config.ts", content: `export const key = "${fake.supabase}";\n` }],
    ["Edit", { file_path: "src/aws.ts", old_string: "x", new_string: `const id = "${fake.aws}";` }],
    ["Edit", { file_path: "config.yml", old_string: "x", new_string: `password: ${fake.literal}` }],
    ["MultiEdit", { file_path: "a.ts", edits: [{ old_string: "x", new_string: `client_secret = "${fake.literal}"` }] }],
    ["NotebookEdit", { notebook_path: "n.ipynb", new_source: `api_key = "${fake.literal}"` }],
    ["Bash", { command: `echo ${fake.github} > token.txt` }],
    ["Bash", { command: `curl -H "Authorization: token ${fake.github}" https://api.github.com/user` }],
    ["Write", { file_path: "id", content: `${fake.key}\nabc\n` }],
  ])("blocks %s writing a secret value", (tool, input) => {
    const result = run(tool, input);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("secret value guard blocked");
    expect(result.stderr).toContain("1Password");
    for (const value of Object.values(fake)) expect(result.stderr).not.toContain(value);
  });

  it.each([
    ["Write", { file_path: "app/.env.op", content: "API_TOKEN=op://app/runtime/API_TOKEN\nDATABASE_URL=op://app/runtime/DATABASE_URL\n" }],
    ["Write", { file_path: "src/config.ts", content: "export const token = process.env.API_TOKEN;\nconst password = env.DB_PASSWORD;\n" }],
    ["Edit", { file_path: "src/a.ts", old_string: "x", new_string: "const secret = `${prefix}${suffix}`;" }],
    ["Edit", { file_path: "README.md", old_string: "x", new_string: "Set GITHUB_TOKEN=GITHUB_TOKEN_2024 to the variable name." }],
    ["Bash", { command: "pnpm secrets:run app -- pnpm test" }],
    ["Bash", { command: "git status" }],
    ["Write", { file_path: "notes.md", content: "Keys and tokens live in 1Password.\n" }],
  ])("allows %s without a secret value", (tool, input) => {
    expect(run(tool, input).status).toBe(0);
  });

  it("reports kinds without echoing values", () => {
    expect(secretValueKinds(`token: ${fake.github}`)).toEqual(["provider token", "literal credential"]);
    expect(secretValueKinds("API_KEY=op://app/runtime/API_KEY")).toEqual([]);
    expect(writtenTexts({ content: "a", edits: [{ new_string: "b" }], command: "c" })).toEqual(["a", "c", "b"]);
  });
});
