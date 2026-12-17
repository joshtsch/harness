import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const hook = resolve("scripts/claude-hooks/secret-command-guard.mjs");
const run = (command: string) =>
  spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_input: { command } }), encoding: "utf8" });

describe("secret command guard", () => {
  it.each([
    "bw get notes hcp-inputs",
    "bw unlock --raw",
    "bw",
    "/opt/homebrew/bin/bw list items",
    "cd x && bw export",
    "bw get notes hcp-inputs | node --import tsx scripts/hcp-projects.ts plan --variables-file -",
    "pnpm hcp:projects plan",
    "pnpm run hcp:projects apply",
    "node --env-file=.env --import tsx scripts/hcp-projects.ts plan",
    'sh -c "bw get password x"',
    "BW_SESSION=x bw list items",
    "export S=$(bw unlock --raw)",
    "env FOO=1 bw sync",
    "./scripts/hcp-inputs-note-wizard.sh",
    "pnpm -C . hcp:projects plan",
    "pnpm secrets:init app",
    "pnpm -C ~/projects/harness-public run secrets:init app",
    "node --import tsx scripts/secrets-init.ts app",
    "pnpm --dir /x hcp:projects apply",
    "pnpm -s hcp:projects plan",
    'sh -c "pnpm hcp:projects"',
    'sh -c " bw get notes x"',
    "bash -c '  pnpm hcp:projects plan'",
    "echo ` bw unlock`",
    "bash scripts/hcp-inputs-note-wizard.sh",
    'sh -c "scripts/hcp-inputs-note-wizard.sh"',
    "bws secret list",
    "bws secret get 00000000-0000-0000-0000-000000000000",
    "BWS_ACCESS_TOKEN=$(cat ~/.config/harness/bws/x.token) bws secret list",
    "/opt/homebrew/bin/bws",
    'X="a b" bws secret list',
    "X='a b' bw unlock",
    "eval bws secret list",
    "eval bw unlock",
    'op read "op://app/runtime/API_KEY"',
    "op inject -i config.tpl -o config.yml",
    "op item get x",
    "op signin",
    "op service-account create agent",
    "op",
    "op --account x read op://a/b/c",
    "env X=1 op read op://a/b/c",
    'sh -c "op item get x"',
    "export K=$(op read op://a/b/c)",
    "/opt/homebrew/bin/op read op://a/b/c",
    "op run -- true && op read op://a/b/c",
    "op run --env-file .env.op -- op read op://a/b/c",
    "op run --no-masking -- env",
    "bws run -- bws secret get x",
    "OP_RUN_NO_MASKING=true op run -- env",
    "op run -- /usr/bin/env op read op://a/b/c",
    "op run -- timeout 5 op read op://a/b/c",
    "nice bw unlock",
  ])("blocks %s and sends the user to their own terminal", (command) => {
    const result = run(command);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("run the command themselves in a separate terminal");
  });

  it.each([
    "cat scripts/secrets-init.ts",
    "pnpm vitest run src/__tests__/secrets-init.test.ts",
    "git commit -m 'add pnpm secrets:init'",
    "bw status",
    "bw --help",
    "git commit -m 'bwrap'",
    "git commit -m 'feat: block bw (except status) and hcp:projects'",
    "echo bw get",
    "pnpm hcp:projects-docs",
    "git add scripts/hcp-projects.ts src/x.ts",
    "bash -n scripts/hcp-inputs-note-wizard.sh",
    "grep -n 'trap' scripts/hcp-inputs-note-wizard.sh",
    "sed -n '1,5p' scripts/hcp-inputs-note-wizard.sh",
    "git show HEAD -- . ':!scripts/hcp-inputs-note-wizard.sh'",
    "vitest run src/__tests__/hcp-projects-cli.test.ts",
    "bws run --project-id 00000000-0000-0000-0000-000000000000 -- pnpm dev",
    "bws project list",
    "bws --version",
    "op run --env-file .env.op -- pnpm dev",
    'OP_SERVICE_ACCOUNT_TOKEN="$(cat ~/.config/harness/op/x.token)" op run --env-file .env.op -- pnpm dev',
    "op whoami",
    "op service-account ratelimit",
    "op --help",
    "op --version",
    "git commit -m 'op: read docs'",
    "echo op read",
    "cd op",
  ])(
    "allows %s",
    (command) => expect(run(command).status).toBe(0),
  );
});
