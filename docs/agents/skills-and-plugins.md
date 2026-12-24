# Skills and Plugins

How the harness installs, routes, and verifies project skills and agent plugins,
and the Claude Code project settings. General tool intake lives in
[Tooling](tooling.md).

## Skill inventory and plugins

`capabilities.yml` defines provider-neutral skill purposes; `agent-policy.yml`
assigns each locked skill to one capability with its canonical route, companions
and provider support. CI runs `pnpm capabilities check`; run it locally after
changing the lock or policy. To select a skill, run
`pnpm capabilities route <provider> <capability>`. A degraded route needs
`--allow-degraded` after reviewing its limitations. An `available` skill is only
a dependency and cannot be a primary route.

`pnpm init:harness --provider <provider>` restores, links and verifies skills and
plugins, and its errors give the install commands. After using a capability, run
`pnpm capabilities record <provider> <capability>` to append a redacted event
under `docs/.scratch/`. For task choice and modes, see
[Agent role routing](agent-roles.md#capability-routing).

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
- Initialization never deletes the installed copy of a skill removed from the
  lock. `.codex/config.toml` and `.gemini/settings.json` keep excluding it;
  delete `.agents/skills/<name>/` in an existing checkout.
- `harness-memory` is the canonical vault workflow and depends one way on
  `knowledge-routing`. Use `pnpm capabilities route codex harness-memory` (or
  provider `gemini`). Data migration requires its own reviewed scope. Discover
  active vaults with `pnpm wikis --json`; see
  [the rollout preview](harness-memory.md#migration-preview).
- Author skills that work unchanged outside this harness in the shared
  `joshtsch/skills` repository, then install them here with `pnpm dlx skills`.
  Keep existing installations intact until each skill is reviewed for ownership
  and migrated deliberately.
- The `joshtsch/skills` entry `save` depends on harness workflows; migrate it to
  `harness-skills/` in a separate inventory change.
- `mattpocock/skills` is an approved external skill source, not a native Codex
  plugin. Install selected skills project-locally with `pnpm dlx skills`; keep it
  in `.codex/skill-sources.yml`, not `.codex/plugins.yml`, and use the manifest's
  recorded installer command. Claude Code uses its native
  `mattpocock-skills@claude-plugins-official` plugin instead; initialization
  stops linking the locked copies for Claude once that plugin is installed at
  user scope or for the harness root.
- During local development of a skill in another repository, use a symlink into
  `.agents/skills/` so the harness loads the working copy without copying unpushed
  changes. Keep that target outside this repository; never commit the symlink.
- The current `codex plugin` CLI exposes marketplace and plugin installation at the
  host level; it does not expose a project-local flag. Approved plugins may therefore
  be installed at host level when explicitly listed in `.codex/plugins.yml`. Do not
  route native plugins through `pnpm dlx skills`.
- Keep `enabledPlugins` in `.claude/settings.json` aligned with
  `.codex/plugins.yml` and `projects/.claude/settings.json`; tests compare them.
  `claude plugin install --scope project` installs only for the folder it runs in,
  so each settings file needs its own install.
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
`enforcement-routing`, `interview`, and `orchestrator`
(`pnpm evaluate:<skill> prepare` and `check`). Follow the
[harness-memory evaluation procedure](harness-memory.md#behavioral-evaluation):
independent agents run each `runs/<case>/prompt.md`, `check` covers only
mechanical invariants, and each response still needs review against its rubric.
The `orchestrator` evaluation covers planning only, not messaging, CI, stacking
or merge gates at run time.

`pnpm evaluate:agent-text` tests whether always-loaded instruction text changes
what an agent does. Before adding a line to `AGENTS.md`, add a probe to
`tests/fixtures/agent-text-evals.json` and show that agents fail it without the
line; see [Enforcement](documentation-strategy.md#enforcement). Give each prompt to
several fresh agents that do not load this repository's instructions, or the
`none` arm already has them: start them outside the harness, or use Claude Code's
`Explore` subagents, and first ask one which project instructions it can see. Save
each reply as `responses/<arm>-<n>.md`. The grader matches patterns, so read the
replies before relying on a score.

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

- **Deny rules** block Claude from reading or editing environment, Worker secret,
  Terraform variable and state, and key files. Example templates stay readable
  through `!` carve-outs, which must follow the deny rule they narrow. They miss
  `grep -r`, scripts that open files, and reads through the resolved target of
  the `.secure-documents` symlink.
- Claude Code loads `.claude/settings.json` only from a session's primary working
  directory. A session started in a project worktree gets deny rules only from
  that repository or from the user's `~/.claude/settings.json`. Those user settings
  must deny Read and Edit of the same files, and in every session of the CLI
  credential files the tracked rules leave out: `~/.config/harness/op/*.token`,
  `~/.terraform.d/credentials.tfrc.json`, `~/.aws/credentials`,
  `~/.config/gh/hosts.yml`, Wrangler's `config/*.toml` and `~/.ssh/id_*`. The secret
  guard sees only Bash, not the Read tool. User settings ignore `!` carve-outs;
  read a template with `git show HEAD:<path>`.
- **Git guard** (`src/git-guard.ts`) checks commits, pushes to `main` or `master`,
  `gh issue create` labels, and the bodies of `gh issue` and `gh pr` calls. A
  **stack guard** in the same hook stops a change request that skips
  [the open stack](session-lifecycle.md#when-to-start-from-the-default-branch);
  it misses `gh pr edit --base`. `main` has no active branch protection yet; see
  [required checks](contributing.md#executable-ci-and-required-checks).
- **Secret guard** (`scripts/claude-hooks/secret-command-guard.mjs`) blocks secret
  CLIs and shell reads of credential files; its test file lists the allowed forms.
  It misses `grep -r`, copies such as `cp .env x`, and commands that print state,
  such as `terraform show -json`.
- **Default-clone guard** (`src/default-clone-guard.ts`) blocks writes inside
  `projects/<project>/`. For Bash it sees only redirection and `tee` targets.

The hooks block the call when they cannot run, for example before
`pnpm install`. They apply only to Claude Code; Codex and Gemini sessions rely
on the written rules.
