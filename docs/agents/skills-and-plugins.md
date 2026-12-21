# Skills and Plugins

How the harness installs, routes, and verifies project skills and agent plugins,
and the Claude Code project settings. General tool intake lives in
[Tooling](tooling.md).

## Skill inventory and plugins

`capabilities.yml` defines provider-neutral skill purposes and contracts.
`agent-policy.yml` assigns each locked project skill to one capability, names its
canonical route, declares companions and wrapper dependencies, and records Codex,
Gemini, and Claude Code support.
CI runs `pnpm capabilities check`; run it locally after changing the lock or policy. To select a
project skill, run `pnpm capabilities route <provider> <capability>`; add
companions by capability name. A degraded route needs `--allow-degraded` after
reviewing its limitations. `pnpm init:harness` checks that the policy covers
every locked project skill. With `--provider gemini`, it also checks that
Gemini has loaded project-local canonical skills and disabled noncanonical or
unavailable ones. `.gemini/settings.json` loads `AGENTS.md` for Gemini and
applies those skill exclusions. With `--provider claude`, it checks that
`CLAUDE.md` imports `AGENTS.md`, links each canonical, Claude-supported skill from
`.agents/skills/` into ignored `.claude/skills/`, and removes only links it
created for skills that are no longer enabled, including skills dropped from
policy. A skill that an enabled Claude plugin bundles counts as not enabled when
that plugin is installed at user scope or for the harness root, so Claude loads
only the plugin's copy. Init lists plugins with `claude plugin list --json` for
this check. It refuses to replace any other
`.claude/skills/` entry. Add `--json` to emit provider, capability, and skill
names as redacted selection output. After a capability is actually used, run
`pnpm capabilities record <provider> <capability>` to append a redacted usage
event under ignored `docs/.scratch/`. The event contains only timestamp,
provider, capability, mode/task kind, companion, and skill names; it contains
no prompt or transcript. The same command records a mode after it is used.
Initialization also [reports project clone availability](session-lifecycle.md#initialization-and-project-clones);
`--clone-projects` opts into restoring missing clones before dependency restoration.
An installed `available` skill can serve as a canonical skill's dependency but
cannot be selected as a primary route. Follow the task-choice and mode-routing
rules in [Agent role routing](agent-roles.md#capability-routing).

This routing check governs the project skill inventory. Host-global skills and
plugin-bundled skills have separate installation and enablement controls.

Skills and plugins are dependencies of the harness workflow, but their installation
scope must remain explicit:

- When a requested skill is missing from the project inventory, check
  `.codex/skill-sources.yml` before reporting it unavailable. A skill package or
  repository is not a native plugin; use the listed project-local installer and
  then add the skill to capability policy when it should be routable.
- Install skills without their own plugin through `pnpm dlx skills` using its
  project-local mode. Do not install those skills globally. Native plugins are the
  exception and use the Codex/plugin installer described by `.codex/plugins.yml`.
- Track external project-installed skills in `skills-lock.json`. Generated or
  pulled files under `.agents/skills/` are ignored and restored with
  `pnpm dlx skills experimental_install` during harness initialization.
- Author harness-coupled skills in tracked `harness-skills/<name>/`. Harness
  initialization links them into `.agents/skills/` and checks them alongside the
  external skill inventory. Add each skill to `capabilities.yml` and
  `agent-policy.yml`; do not add it to `skills-lock.json`.
- `orchestrator` and `consolidate` are Claude Code only. `.codex/config.toml`
  disables each with a name-based `[[skills.config]]` entry, and
  `.gemini/settings.json` excludes them.
- `grill-with-docs` and `initialize-llm-wiki` are removed from the lock and
  policy. Initialization never deletes installed copies, so
  `.codex/config.toml` and `.gemini/settings.json` keep excluding them; delete
  `.agents/skills/<name>/` for each in an existing checkout. `grilling` stays
  locked as an `available` dependency of `improve-codebase-architecture` only.
- `harness-memory` is the canonical vault workflow and depends one way on
  `knowledge-routing`. Use `pnpm capabilities route codex harness-memory` (or
  provider `gemini`). Data migration requires its own reviewed scope. Discover
  active vaults with `pnpm wikis --json`; see
  [the rollout preview](harness-memory.md#migration-preview).
- Author skills that work unchanged outside this harness in the shared
  `joshtsch/skills` repository, then install them here with `pnpm dlx skills`.
  Keep existing installations intact until each skill is reviewed for ownership
  and migrated deliberately.
- The current `joshtsch/skills` entry `save` depends on harness workflows;
  migrate it to `harness-skills/` in a separate inventory change. `scope-router`
  is removed from this harness's skill lock (it remains in `joshtsch/skills`):
  `project-discovery` decides where a task or
  capability belongs, and `knowledge-routing` places durable knowledge.
  Initialization never deletes installed copies, so `.codex/config.toml` and
  `.gemini/settings.json` keep excluding it; delete `.agents/skills/scope-router/`
  and the `.claude/skills/scope-router` link in an existing checkout.
  `agent-system-audit` and `ui-consistency-audit` are the broadly reusable
  entries in that source set.
- `mattpocock/skills` is an approved external skill source, not a native Codex
  plugin. Install selected skills project-locally with `pnpm dlx skills`; keep it
  in `.codex/skill-sources.yml`, not `.codex/plugins.yml`, and use the manifest's
  recorded installer command. Claude Code uses its native
  `mattpocock-skills@claude-plugins-official` plugin instead; initialization
  stops linking the locked copies for Claude once that plugin is installed at
  user scope or for the harness root.
- `diagnosing-bugs` is the canonical route for failure diagnosis; see
  [diagnosis routing](agent-roles.md#diagnosis-routing). `codebase-design` and
  `improve-codebase-architecture` keep separate routes; see
  [codebase architecture review](agent-roles.md#codebase-architecture-review).
  `investigate-first` is removed from the lock and policy. Initialization never
  deletes installed copies, so `.codex/config.toml` and `.gemini/settings.json`
  keep excluding it; delete `.agents/skills/investigate-first/` in an existing
  checkout.
- During local development of a skill in another repository, use a symlink into
  `.agents/skills/` so the harness loads the working copy without copying unpushed
  changes. Keep that target outside this repository; never commit the symlink.
- The current `codex plugin` CLI exposes marketplace and plugin installation at the
  host level; it does not expose a project-local flag. Approved plugins may therefore
  be installed at host level when explicitly listed in `.codex/plugins.yml`. Do not
  route native plugins through `pnpm dlx skills`.
- For Codex sessions, `pnpm init:harness` verifies every manifest entry with `codex plugin list` and fails
  with the exact installation commands for any missing plugin.
  Inventory capture is bounded at 8 MiB per stdout/stderr stream. Larger output
  fails verification; reduce the inventory output before retrying. Command
  failures report status or availability without reproducing plugin output.
- `.claude/settings.json` enables the same approved plugins for Claude Code:
  `ponytail@ponytail` and `cloudflare@cloudflare` from the Ponytail and
  Cloudflare marketplaces it declares, and `vercel@claude-plugins-official` and
  `supabase@claude-plugins-official` from the official Claude marketplace. It
  also enables `mattpocock-skills@claude-plugins-official` and
  `impeccable@impeccable` (from
  the Impeccable marketplace it declares), which have no Codex counterpart.
  Keep the rest aligned with `.codex/plugins.yml`; a test compares the plugin
  names. Keep `enabledPlugins` in `projects/.claude/settings.json` in step.
  `claude plugin install --scope project` installs for the folder it runs in,
  and sessions in `projects/` load that folder's settings, so each settings file
  needs its own install. For Claude sessions, `pnpm init:harness` checks each
  settings file against `claude plugin list --json`: user-scope installs count
  for both, project and local installs only for their own folder. Its failure
  message gives the install commands; it never installs plugins itself.
- `pnpm init:harness` restores external project skills, links tracked harness skills,
  removes links to harness skills deleted from `harness-skills/`, and verifies every skill in the combined capability inventory is installed at
  `.agents/skills/<name>/SKILL.md`.
- Ponytail, Vercel, and Cloudflare are approved harness-level plugins and are
  listed in `.codex/plugins.yml`. Ponytail's review skills follow
  [Review routing](agent-roles.md#review-routing). Vercel provides shared deployment, Next.js, and
  Vercel workflow guidance; use its connected account only when the user places
  a Vercel project in scope. Cloudflare bundles platform skills and the remote
  Cloudflare MCP server. Installing it grants no DNS or infrastructure write
  access: the `read`, `write`, or `read_write` access of each
  [`tool_mappings` target](project-configuration.md), such as a `dns`
  mapping, and the
  [Terraform coverage gate](infrastructure.md#terraform-coverage-gate) still
  govern every write. Nothing mechanical gates the MCP server: it acts with
  whatever its OAuth grant allows, so grant the narrowest scopes its consent
  screen offers.

The manifest records identity, source, and installation instructions; it does not
contain credentials or plugin output.

## Overlapping skills

Skills may overlap in purpose when each has an explicit reason to be there. A
skill that overlaps a routed skill keeps its own route only when it states a
distinct use: its audience (an agent or a human reader), its output, or its
method. Its routing section in [Agent role routing](agent-roles.md) names that
use and says when to pick each skill. A skill that cannot state a distinct use
is consolidated: it stays only as an `available` dependency, or it leaves the
lock. For example, `codebase-design` serves an agent doing the design work,
while `improve-codebase-architecture` writes an HTML report for the user to read.

`pnpm capabilities check` allows one canonical skill per capability, so two
routed skills always have separate capabilities. Whether two capabilities
overlap is a judgment call, so the routing review in
[contributing](contributing.md) checks it when a change adds or reroutes a skill.

## Local skill development

For local development, link a skill with:

```sh
pnpm link:skill <skill-name> <path-to-skill-directory>
```

The command refuses to replace an existing skill directory or link. Remove the local
link manually before relinking a skill.

Behavioral evaluations exist for `harness-memory`, `knowledge-routing`,
`enforcement-routing`, `interview`, and `orchestrator` (`pnpm evaluate:<skill> prepare` and `check`). All follow
the [harness-memory evaluation procedure](harness-memory.md#behavioral-evaluation):
independent agents run each `runs/<case>/prompt.md`, `check` covers only
file and report-shape invariants, and each response still needs review against
its case rubric. The two routing skills share `scripts/evaluate-routing-skill.ts`:
each case leaves its workspace unchanged (a synthetic repository, or a harness
snapshot for `knowledge-routing`) and must split the request into at least the
expected number of report rows.
`interview` uses `scripts/evaluate-interview.ts`: each case must ask exactly one
question, keep its decision tree in one `docs/.scratch/` file (none for a single
decision), and change nothing outside scratch and domain docs. Cases record
only the message text, so `check` does not cover the interactive question
tool call. `prepare` takes the `domain-modeling` directory as an optional
second argument.
`orchestrator` uses `scripts/evaluate-orchestrator.ts` and covers auto-mode
planning only: each case hands over a synthetic epic and the agent writes
`plan.json` without starting sessions or running commands. `check` covers
slices, one stack of bases in slice, dependency and rank order, skipped
issues, one implementer and reviewer per issue in start order, parked
briefs, no brief telling a child to merge, distinct reviewer Storybook ports,
and open questions recorded as `ready-for-human`
sub-issues, filed only when authorized. Session messaging, CI, stacking and
the manual review gate before each merge at run time stay uncovered.

## Impeccable installation

[pbakaus/impeccable](https://github.com/pbakaus/impeccable) is an approved
external skill source. Install its single `impeccable` skill project-locally:

```sh
pnpm dlx skills add pbakaus/impeccable --skill impeccable --agent codex gemini-cli --yes
pnpm capabilities check
```

Track the installation in `skills-lock.json` and `.codex/skill-sources.yml`.
The installed guidance and launcher stay ignored under `.agents/skills/`.
Harness initialization restores them with the existing skills installer.
Codex and Gemini use the shared project-local skill. Claude Code uses the native
`impeccable@impeccable` plugin instead; initialization stops linking the locked
copy for Claude once that plugin is installed at user scope or for the harness
root. Restart the agent session if the new skill does not appear.

This installs the skill without Impeccable's native hooks. Automatic edit
detectors are not enabled; follow the upstream manual detector guidance during
UI verification. Hook installation is separate project configuration work.

The bundled launcher runs a native engine. If no matching engine is available,
it downloads a versioned engine into `~/.impeccable/bin/` on first use and checks
its SHA-256 hash. That cache does not make the skill installation user-wide.
Network or execution restrictions can prevent the launcher from running.
In that case, report the failure before the next tool call, read the target's
existing `PRODUCT.md` and `DESIGN.md` directly, and continue permitted planning
or editing. Never claim runtime or detector verification that did not run.

Live iteration additionally needs a target dev server and browser support.
It is optional and is not exercised by skill installation. Keep its temporary
output inside the target worktree and out of tracked files. See
[UI design routing](agent-roles.md#ui-design-routing) for ownership and precedence.

## Claude Code settings

Tracked `.claude/settings.json` applies to Claude Code sessions started in the
harness. Sessions started in `projects/` load the force-tracked
`projects/.claude/settings.json` instead, which registers the same hooks through
`$CLAUDE_PROJECT_DIR/../scripts/`. Keep the hook lists in both files in step.
Personal overrides, including deny rules and hooks that enforce a rule binding
only one user, belong in ignored `.claude/settings.local.json` for sessions
started in the harness, and in `projects/.claude/settings.local.json` for
sessions started in `projects/`.

- **Deny rules** in both settings files block Claude from reading or editing
  environment files (`.env`, `.env.*` and `*.env`, at any depth) and
  Cloudflare Worker local secrets (`.dev.vars` and `.dev.vars.*`), Terraform
  variable and state files (`*.tfvars`, `*.tfstate*`), and key files (`*.pem`,
  `*.key`, `*.p12`). The harness
  file also blocks reading `.secure-documents/`. `.env.example` and
  `.dev.vars.example` stay readable and editable through `!` carve-outs in the
  deny list. An allow rule can't
  override a deny rule, so the carve-out must be in the deny list, after the
  rule it narrows; see [Claude Code permissions](https://code.claude.com/docs/en/permissions).
  The rules also cover the Bash file commands Claude Code recognizes, such as
  `cat`, `head`, `tail`, `sed` and `tee`, and redirection targets. They don't
  cover commands that read files without naming them, such as `grep -r`, or
  scripts that open files themselves. They also don't cover reads through the
  resolved target of the `.secure-documents` symlink. Data-safety rules still
  apply in all of these cases.
- Claude Code loads `.claude/settings.json` only from a session's primary
  working directory. So neither file covers a session started in a project
  worktree under the [external worktree root](project-configuration.md#worktree-root),
  or anywhere else outside the harness tree. Those sessions get env deny rules
  only from the project repository's own `.claude/settings.json` or from the
  user's settings. The user's `~/.claude/settings.json` should deny Read and
  Edit of the CLI credential files above, the key, Terraform variable and
  state file patterns, and env and `.dev.vars` files under the worktree root.
  User settings ignore `!` carve-outs, so example files there stay denied;
  read a template with `git show HEAD:<path>`.
- **Commit guard** (`scripts/claude-hooks/git-guard.mjs`, Bash) blocks commits
  on `main` or `master`, commits of `projects.local.yml` or environment files
  other than `.env.example` and `.env.op`, a staged `.env.op` with any line that
  is not blank or a `NAME=op://<vault>/runtime/NAME` reference (see
  [Project 1Password resources](project-configuration.md#project-1password-resources)),
  and staged diffs the sensitive-content scan flags.
  Pushes are not guarded, and `main` has no active branch protection yet; see
  [required checks](contributing.md#executable-ci-and-required-checks). The same hook checks
  the body of `gh issue` and `gh pr` `create`, `edit`, and `comment` calls
  (inline `--body` or `--body-file`) with the markdown publication check and the
  sensitive-content scan; a body from standard input is blocked.
- **Secret guard** (`scripts/claude-hooks/secret-command-guard.mjs`, Bash)
  blocks the Bitwarden CLI (`bw`, except `status`, `--help` and `--version`),
  `hcp:projects` runs and `scripts/hcp-inputs-note-wizard.sh`, which read tier
  4 secrets, `secrets:init` runs, which sign in as the owner, and the Secrets
  Manager CLI (`bws`) except `run`, `project`, `--help` and `--version`, so
  agents do not print tier 3 values. It blocks the 1Password CLI (`op`) the
  same way, except `run`, `whoami`, `service-account ratelimit`, `--help` and
  `--version`; `op inject` is blocked because it writes plaintext files, and so
  is `op run --no-masking`. `secrets:sync` is blocked unless it has
  `--dry-run`, because it copies values to hosting platforms. A secret CLI after ` -- ` counts as a command, so
  `op run -- op read …` is blocked. A quoted argument that starts with a secret
  CLI name is blocked too; pass such text with `--body-file`. It tells the
  agent to ask the user to run the command in their own terminal. It matches command
  text, not a shell parse: `bw` counts where a command starts, including after
  `$(` or a quote, so `sh -c "bw …"` is blocked and a mention in a commit
  message is not.
  It also blocks shell reads of credential files at any path: a reader command
  (`cat`, `head`, `sed`, `grep`, `rg`, `source` and similar) or a `<` redirect
  that names `.env*` other than `.env.example`, `*.env`, `.dev.vars*` other
  than `.dev.vars.example`, `*.tfvars`, `*.tfstate*`, `*.pem`, `*.key`,
  `*.p12`, a private key under `~/.ssh/id_*`, or a CLI credential file:
  `~/.config/harness/op/*.token`, `~/.terraform.d/credentials.tfrc.json`,
  `~/.aws/credentials`, `~/.config/gh/hosts.yml` or Wrangler's
  `~/Library/Preferences/.wrangler/config/*.toml`. Tools that load such a file
  themselves, such as `pnpm secrets:run`, `op run --env-file .env.op`,
  `node --env-file`, `wrangler`, `terraform` and `gh`, still run.
  `grep -r` over a directory and copies such as `cp .env x` get through.
  So do commands that print state themselves, such as `terraform show -json`
  and `terraform state pull`.
- **Default-clone guard** (`scripts/claude-hooks/default-clone-guard.mjs`, Edit,
  Write, NotebookEdit, and Bash) blocks writes inside `projects/<project>/` for
  configured projects and points to `pnpm worktree`. For Bash it sees only
  redirection and `tee` targets.
- **Secret value guard** (`scripts/claude-hooks/secret-value-guard.mjs`, Edit,
  Write, NotebookEdit, and Bash) blocks a call whose new text or command holds
  a likely secret value: a private key marker, a provider token such as
  `sb_secret_…`, `ghp_…` or `AKIA…`, or a key, secret, token or password
  assigned a literal of 16 or more characters with a letter and a digit. It
  names only the kind, never the value, and points to an `op://` reference in
  `.env.op` and `pnpm secrets:run`. References, variable reads such as
  `process.env.NAME` and all-caps variable names pass. It sees the text being
  written, not the file afterwards, so a value assembled across edits or copied
  by a command gets through; the commit guard and CI are the backstops. Build
  test fixtures from joined fragments.

The guards block the call when they cannot run, for example before
`pnpm install`. They apply only to Claude Code; Codex and Gemini sessions rely
on the written rules.
