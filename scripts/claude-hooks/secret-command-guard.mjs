// Claude Code PreToolUse hook for Bash. Blocks commands that would put tier 4
// secrets (ADR-0019) in an agent's view: Bitwarden CLI reads and unlocks, and
// hcp:projects runs, which take the protected project inputs map. It also blocks
// Secrets Manager CLI reads (`bws secret …`), which print tier 3 values; `bws run`
// injects them into a child process instead (ADR-0020). The 1Password CLI (`op`) is
// held to the same rule (ADR-0021), and `secrets:sync` and
// `preview:process` may only dry-run. Exit 2 blocks.
// shortcut: matches command text, not a shell parse. A command word is one at the
// start, after a separator, `$(`, a backtick or a quote (so `sh -c "bw …"` is
// caught), or after env/sudo-style prefixes and VAR=value assignments. A quoted
// mention that starts with `bw` is blocked too, which fails closed. `script` and
// `unbuffer` count as prefixes because they supply the terminal `preview:process` asks for.

let input = "";
for await (const chunk of process.stdin) input += chunk;
const command = JSON.parse(input || "{}").tool_input?.command ?? "";

// A backtick always starts a command. After a quote the command must start at once
// (`'x' path` is an argument), unless the quote follows -c (`sh -c " bw …"`).
// ` -- ` starts one too, so `op run -- op read …` cannot hide a read in the child command.
const commandWord = String.raw`(?:(?:^|[\n;&|(\x60])\s*|\s--\s+|-c\s+["']\s*|["'])(?:(?:\S*/)?(?:env|command|sudo|exec|eval|xargs|nohup|time|nice|unbuffer)\s+|timeout\s+\S+\s+|(?:\S*/)?script(?:\s+-\S+(?:\s+\d+)?)*\s+[^-\s;&|]\S*\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\$\([^)]*\)|\S)*\s+)*`;
const bitwarden = new RegExp(String.raw`${commandWord}(?:\S*/)?bw(?=$|[\s;&|)"'\x60])(?:\s+([^\s;&|)"'\x60]+))?`, "g");
const blocked = [];
for (const match of command.matchAll(bitwarden)) {
  // `bw status` prints only lock state; `--help` and `--version` print no vault data.
  if (!["status", "--help", "-h", "--version", "-v"].includes(match[1] ?? "")) blocked.push("the Bitwarden CLI (`bw`)");
}
// shortcut: `bws run -- env` still prints values; tier 3 accepts that blast radius (ADR-0019).
const secretsManager = new RegExp(String.raw`${commandWord}(?:\S*/)?bws(?=$|[\s;&|)"'\x60])(?:\s+([^\s;&|)"'\x60]+))?`, "g");
for (const match of command.matchAll(secretsManager)) {
  if (!["run", "project", "--help", "-h", "--version", "-V"].includes(match[1] ?? "")) {
    blocked.push("the Secrets Manager CLI (`bws`) outside `bws run` and `bws project`");
  }
}
// 1Password CLI (ADR-0021): `op run` injects into a child process; `op inject` writes
// plaintext files and `op read`/`op item` print values, so only a short allowlist runs.
const onePassword = new RegExp(String.raw`${commandWord}(?:\S*/)?op(?=$|[\s;&|)"'\x60])(?:\s+([^\s;&|)"'\x60]+))?(?:\s+(ratelimit)(?=$|[\s;&|)"'\x60]))?`, "g");
for (const match of command.matchAll(onePassword)) {
  const [, sub = "", next = ""] = match;
  // `--no-masking` (or OP_RUN_NO_MASKING) turns off the masking `op run` applies to values in child output.
  const unmasked = sub === "run" && /\s--no-masking\b|OP_RUN_NO_MASKING=/.test(command);
  if (unmasked || (!["run", "whoami", "--help", "-h", "--version"].includes(sub) && !(sub === "service-account" && next === "ratelimit"))) {
    blocked.push("the 1Password CLI (`op`) outside `op run`, `op whoami` and `op service-account ratelimit`");
  }
}
if (new RegExp(String.raw`${commandWord}(?:pnpm|npm|yarn)\s+(?:-\S+(?:\s+[^-\s]\S*)?\s+)*(?:run\s+(?:-\S+(?:\s+[^-\s]\S*)?\s+)*)?hcp:projects(?=$|[\s;&|)"'\x60])|hcp-projects\.ts\s+(?:plan|apply)\b`).test(command)) {
  blocked.push("`hcp:projects`, which reads the protected project inputs");
}
if (new RegExp(String.raw`${commandWord}(?:pnpm|npm|yarn)\s+(?:-\S+(?:\s+[^-\s]\S*)?\s+)*(?:run\s+)?secrets:init(?=$|[\s;&|)"'\x60])|\b(?:node|tsx)\b[^;&|\n]*secrets-init\.ts\b`).test(command)) {
  blocked.push("`secrets:init`, which creates 1Password resources as the owner");
}
// `secrets:sync` copies workload values to hosting platforms (ADR-0021) and `preview:process` holds the
// owner's deploy key; only their dry runs, which print names, are the agent's.
const dryRunOnly = [
  ["secrets:sync", String.raw`secrets-sync\.ts\b`, "which copies values to hosting platforms"],
  ["preview:process", String.raw`project-preview\.ts\b(?!\s+install\b)`, "which deploys with the owner's key"],
];
for (const [script, file, effect] of dryRunOnly) {
  const pattern = new RegExp(String.raw`${commandWord}(?<runner>pnpm|npm|yarn|bun)\s+(?:-\S+(?:\s+[^-\s]\S*)?\s+)*(?:run(?:-script)?\s+(?:-\S+(?:\s+[^-\s]\S*)?\s+)*)?${script}(?=$|[\s;&|)"'\x60])(?<args>[^;&|\n#]*)|\b(?:tsx|node|bun)\s[^;&|\n#]*?${file}(?<direct>[^;&|\n#]*)`, "g");
  for (const match of command.matchAll(pattern)) {
    let args = match.groups.args ?? match.groups.direct;
    // npm keeps flags before ` -- ` for itself, so only what follows reaches the script.
    if (match.groups.runner === "npm") args = args.includes(" -- ") ? args.slice(args.indexOf(" -- ") + 4) : "";
    // Substitutions and quotes can hide or drop the flag; fail closed rather than parse them.
    const plain = !/[$\x60"'\\]/.test(args);
    if (!plain || !/(?:^|\s)--dry-run(?=$|\s)/.test(args)) blocked.push(`\`${script}\` without \`--dry-run\`, ${effect}`);
  }
}
if (new RegExp(String.raw`${commandWord}(?:bash\s+|sh\s+)?(?:[\w.~/-]*/)?hcp-inputs-note-wizard\.sh(?=$|[\s;&|)"'\x60])`).test(command)) {
  blocked.push("the project inputs note wizard");
}

// Credential files: deny rules stop Claude's file tools, not every shell reader. Tools that
// load these files themselves (`op run --env-file`, `node --env-file`, wrangler) stay allowed.
// shortcut: checks reader commands and `<` redirects that name the file; `grep -r .`, globs
// that don't start with the name, and copies (`cp .env x`) get through. Upgrade to a shell parse if that matters.
const credentialFile = (word) => {
  const path = word.replace(/["']/g, "");
  const name = path.split("/").pop();
  if (/^(?:\.env|\.dev\.vars)/.test(name)) return !/^\.(?:env|dev\.vars)\.example$/.test(name);
  return (
    /\.(?:env|tfvars|pem|key|p12)$|\.tfstate/.test(name) ||
    /\.config\/harness\/op\/[^/]*\.token$|\.terraform\.d\/credentials\.tfrc\.json$|\.aws\/credentials$|\.config\/gh\/hosts\.yml$|\.wrangler\/config\/[^/]*\.toml$/.test(path) ||
    (/\.ssh\/id_/.test(path) && !name.endsWith(".pub"))
  );
};
const reader = new RegExp(String.raw`${commandWord}(?:\S*/)?(cat|tac|less|more|head|tail|sed|awk|gawk|grep|egrep|fgrep|rg|ag|strings|xxd|od|hexdump|bat|nl|cut|sort|uniq|diff|cmp|base64|jq|yq|source|\.)(?=$|\s)((?:"[^"]*"|'[^']*'|[^;&|\n)\x60"'])*)`, "g");
// These take a pattern, script or filter before their files (`grep -n .env docs` reads docs). When a flag
// supplies it (`-e`, `-f`, also clustered as `-eAPI` or `-of`), only the word after a bare -e is dropped.
const takesProgram = /^(?:sed|awk|gawk|grep|egrep|fgrep|rg|ag|jq|yq)$/;
const readArgs = [...command.matchAll(reader)].flatMap(([, name, args]) => {
  const words = args.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? [];
  if (!takesProgram.test(name)) return words;
  if (words.some((word) => /^-[^-]*[ef]|^--(?:regexp|expression|file)(?:=|$)/.test(word))) {
    return words.filter((word, index) => !/^(?:-e|--regexp|--expression)$/.test(words[index - 1] ?? ""));
  }
  const program = words.findIndex((word) => !word.startsWith("-"));
  return words.filter((_, index) => index !== program);
});
const redirects = [...command.matchAll(/<\s*([^\s;&|)<]+)/g)].map((match) => match[1]);
if ([...readArgs, ...redirects].some(credentialFile)) {
  blocked.push("a read of a credential file (env, `.dev.vars`, key, Terraform or CLI token file)");
}

if (blocked.length > 0) {
  console.error(
    `Harness secret guard blocked this command: it runs ${[...new Set(blocked)].join(" and ")}. ` +
      "Agents must not see these secrets. Ask the user to run the command themselves in a separate terminal, " +
      "outside any agent session, and report back only the outcome (see docs/agents/data-safety.md).",
  );
  process.exit(2);
}
