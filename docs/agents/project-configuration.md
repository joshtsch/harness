# Project Configuration

`projects.yml` is the canonical public configuration source. Portable private
project metadata is canonical in the encrypted user-level Supabase record.
`projects.local.yml` is a machine-local overlay/cache using the same schema; sync
portable fields from Supabase and retain machine-specific fields locally. The
harness validates the merged configuration before touching any repository. A
generated runtime representation must never become a second source of truth.

The overlay deep-merges mappings. Local scalar values override public values,
and local lists replace public lists. Keep private repository names, account
identifiers, external resource IDs, CRM records, and personal project context
in the encrypted remote record. Keep machine-specific paths and credentials
local. Do not use Bitwarden as the runtime configuration source; it remains
external custody for secrets and encryption identities.

Each project entry should identify:

- a unique logical name;
- its Git remote and default branch;
- optional project purpose, topics, and exclusions for task discovery;
- `hcp_workspace` when the repository uses Terraform and needs its own HCP Terraform state;
- `hcp_organization` when that project needs a dedicated HCP Terraform organization;
- `hcp_vcs_directory` when HCP Terraform plans the repository's pull requests;
- its issue-tracker type and project key;
- its optional CRM provider;
- its optional business-line memberships and project-level tool mappings;
- its optional child-wiki description, topics, and paths (`wiki.pages`, `wiki.raw`, and `wiki.templates`);
- the project-owned `scripts/setup.sh`;
- required project-specific lint and format checks (`quality.lint` and
  `quality.format`);
- optional `env_files` to copy into new worktrees (see [worktree env files](#worktree-env-files));
- optional `secret_references` for `pnpm secrets:run` (see [run-time variables](#run-time-variables));
- optional `secret_sync` targets for `pnpm secrets:sync` (see [hosted copies](#hosted-copies));
- an optional `start` block for `pnpm start` (see [starting a project's app](#starting-a-projects-app));
- verification and other optional workflow commands.

`hcp_workspace` is an optional, unique HCP workspace name. Set it only for a
project whose infrastructure is managed through Terraform. It is portable
private project metadata, so it may live in `projects.local.yml` and its
encrypted user-level record. The onboarding command derives the complete HCP
workspace list from these fields; a missing field creates no workspace.

`hcp_organization` is optional and requires `hcp_workspace`. When omitted, the
workspace belongs to the shared organization selected by the control plane.
When present, the control plane creates or adopts that HCP organization and
places the project's workspace there. See the
[infrastructure organization policy](infrastructure.md#state-and-execution)
for when to use a dedicated organization. Projects with the same organization
may share its slug.
Organization names are private account metadata and belong only in the local
overlay and encrypted user-level record. The required administrative contact
email belongs in the protected `platform-bootstrap` Terraform variables, never
in project metadata.

`hcp_vcs_directory` is optional and requires `hcp_workspace` and a GitHub `remote`.
It names the directory that holds the repository's Terraform. Setting it connects
the workspace to that repository and its `default_branch`, so a pull request's
unreviewed code runs with the workspace's credentials. Only the owner decides to
set it. Keep it in `projects.local.yml`, and read
[Plans on pull requests](../../infrastructure/hcp/README.md#plans-on-pull-requests) first.

Verification commands use `verification`, and optional commands use `workflows`.
Each entry has `command`, `args`, and optional `required`; verification defaults to
required, workflows default to optional. Commands run from the project worktree.

Common defaults may be declared at the top level and overridden per project. Unknown fields and ambiguous project names should be rejected. Secrets and machine-specific values may come from environment variables; they should not be committed to configuration.

During `pnpm setup:session`, `${ENV_VAR}` target references can resolve from the
process environment or the ignored harness-root `.env` file. Process values take
precedence. The `.env` values are scoped to configuration loading and are not
added to the environment inherited by child project setup commands.

`quality` contains one `lint` command and one non-mutating `format` check. Both
are required checks; `required: false` is rejected. Keep commands native to the
project's package manager and toolchain. A top-level `defaults.quality` is useful
only when its commands apply to every project that inherits it. Otherwise set
the commands per project. Session preparation and direct worktree creation run
both checks as required verification before optional workflows; a missing
quality configuration blocks either setup path.

For example, a Python project using Ruff can configure:

```yaml
quality:
  lint:
    command: uv
    args: [run, ruff, check, .]
  format:
    command: uv
    args: [run, ruff, format, --check, .]
```

The `format` command must check formatting without modifying files. For other
stacks, use the matching package manager and project-native tools; onboarding
examples are listed in [repository intake](repository-intake.md#quality-and-formatting).

The project owns the rule files, tool dependencies, setup behavior, and CI
workflow. CI should run the same lint and format checks and make them required
for changes to merge. The harness runs the configured commands in every session
worktree, so local and agent changes receive the same checks.

## Project discovery

Run `pnpm projects` for a readable inventory or `pnpm projects --json` for agent
use. The command validates merged public/local configuration and includes every
configured project, including projects without wikis. It does not resolve
environment references, contact providers, run project commands, or create
checkouts. Each `projectRoot` is the expected managed-clone path, not proof that
it exists or has the configured identity.

Optional project-level routing fields describe ownership independently of wikis:

```yaml
projects:
  example-app:
    remote: https://github.com/example/example-app.git
    purpose: Manage appointment scheduling
    topics: [appointments, calendars]
    excludes: [billing, shared agent orchestration]
```

`purpose` must be a non-empty string. `topics` and `excludes` must be lists of
unique non-empty strings; empty lists can clear inherited public lists in the
local overlay. These fields are project-specific and cannot be set in defaults.
Existing entries without them remain valid. Local scalar overrides and list
replacement follow the normal overlay rules. `excludes` describes work outside
that project's ownership; it is not a filesystem ignore list or an access rule.

The inventory returns only the logical name, expected checkout path, configured
routing fields, and optional wiki metadata. It omits remotes, trackers, tool
mappings, infrastructure identifiers, and executable commands. Its remaining
metadata may still be private: use it only within the authorized task and do not
copy local inventory into tracked artifacts or public issues. Parse failures
produce a generic CLI error because YAML diagnostics can expose source values.

Use the [project-discovery skill](../../harness-skills/project-discovery/SKILL.md)
when ownership is unclear. It checks likely repository sources before selecting
an existing owner or proposing a new one. Missing metadata or a missing checkout
means missing evidence, not a requirement to create a project. Add or revise
metadata only through an authorized configuration change; discovery is read-only.

## Wiki discovery

Projects with a durable agent wiki declare a short `wiki.description`, a
non-empty `wiki.topics` list, and its relative paths under `wiki`. Run
`pnpm wikis` for a human-readable inventory or `pnpm wikis --json` for agent
discovery. The paths are metadata only; the child repository remains the source
of truth for its wiki content. Topics are routing hints only: agents must also
inspect the source content before selecting a destination.

Business lines are declared under top-level `business_lines` with a stable key, `display_name`, and optional `tool_mappings`. Projects list zero or more business-line keys in `business_lines`. A mapping names a provider and one or more opaque `targets`; each target has an `id`, an `access` value (`read`, `write`, or `read_write`), and an optional `default` flag. Target IDs may use an exact `${ENV_VAR}` reference; the referenced environment variable must be set at load time. Calendar mappings may have one default target, and any writable calendar mapping must have exactly one default writable target. These identifiers select external resources; credentials and external records stay outside `projects.yml`. When multiple business lines provide a tool, reads may return their compatible union; conflicting target definitions fail during resolution, and calendar writes require an explicit default writable target when more than one applies.

CRM configuration is provider-neutral. A project may declare a CRM type, such as `attio`, and later provide provider-specific connection or workflow settings through the corresponding integration.

External tools must be classified by scope before they are added. Shared tools belong in the harness-level MCP configuration; project-specific providers, records, workspace/account mappings, permissions, or overrides belong in the relevant project entry. Temporary tools belong in ignored session state rather than durable configuration. Session tool metadata may contain only `tool_mappings`; resolution precedence is session mapping, project override, then inherited business-line mapping. Session mappings apply only to the loaded session and must contain stable target identifiers, never credentials or external records.

## Provider accounts

A [provider account](../../GLOSSARY.md#business-and-tool-context) is one login and bill held with an
external provider. Declare provider accounts under top-level
`provider_accounts` in `projects.local.yml` only; they are private account
metadata and sync through the encrypted record with `pnpm config:backup`. The
loader rejects the key in `projects.yml`.

```yaml
provider_accounts:
  example-storage:
    plan: paid
    categories: [object-storage, backups]
    notes: Existing backups bucket
  example-hosting:
    plan: free
    categories: [hosting]
    business_line: example-line
```

Each entry requires `plan` (`paid` or `free`) and a non-empty, duplicate-free
`categories` list from the fixed set in `providerAccountCategories` in
`src/project-config.ts`. Optional `business_line` names the account holder and
must be a declared business line; omit it for a personal account. Optional
`notes` holds short free text such as plan limits. Never record amounts,
renewal dates, account identifiers, or credentials. Resources inside an account,
such as buckets, are tool targets, not separate provider accounts.

Before choosing, recommending, or adding an external provider, run
`pnpm accounts --project <name> [--category <category>] [--json]`. A project
with no business line sees personal accounts only; a business-line project sees
its business lines' accounts plus personal accounts. Prefer an in-scope paid
account; when choosing anything else, state why. Without `--project`, the
command lists every account with its holder for harness-level work.

To add or change an entry, run
`pnpm accounts set <name> [--plan paid|free] [--categories a,b]
[--business-line <line> | --personal] [--notes <text> | --clear-notes]`. It
validates the merged configuration and prints the exact final entry without
writing. Show that output to the user and rerun with `--write` only after they
confirm in chat. A new account needs `--plan` and `--categories`; for an
existing account, omitted flags keep their values and `--categories` replaces
the list. `--write` keeps comments in `projects.local.yml` and then updates the
encrypted backup. If the backup fails, the local change stays and the command
exits non-zero; run `pnpm config:backup --replace`. `--skip-backup` writes the
local file only. To remove an account, delete its entry and run the backup.
Adding a category is a code change to the category list.

## Worktree root

The location decision is recorded in [ADR-0002](../adr/0002-isolated-deterministic-worktrees.md#external-root-amendment--october-9-2026).

`HARNESS_WORKTREE_ROOT` is an optional machine-local process environment setting.
Unset or blank uses the sibling `<harness-folder>-worktrees/` of the physical
harness directory. An absolute path is used directly; a relative path resolves
from the physical harness root. The CLI does not load `.env` automatically.

Both `pnpm worktree` and `pnpm setup:session` resolve this setting before
preparing projects. Roots inside the harness, including the harness itself and
symlink aliases, are rejected. Existing ancestors are resolved even when the
target directory has not been created. Project-directory aliases into the
harness are also rejected before worktree creation.

Worktrees use `<root>/<project>/<issue-title>/`. Session manifests, setup
environment (`HARNESS_WORKTREE_PATH`), and subsequent workflow commands use
the actual external path. Creation records `harness.root` in the project clone's
shared Git configuration; `git config --get harness.root` from a linked worktree
finds its owning harness without walking parent directories. Relocating the
harness requires rerunning creation/setup to refresh this pointer.

See [existing worktrees](session-lifecycle.md#existing-worktrees) for preservation,
discovery, migration, and rollback. Listing and pruning commands are tracked in
issue #14; they must use this resolver when implemented.

## Worktree env files

A project whose local stack needs gitignored configuration, such as OAuth
client settings, lists it under `env_files`. Both `pnpm worktree` and
`pnpm setup:session` copy each entry from the project's main clone into a new
worktree after creating it and before the project's `worktree` setup phase:

```yaml
env_files:
  - source: .env              # relative to the main clone
    destination: supabase/.env  # relative to the worktree
    variables:                # optional; omit to copy the whole file
      - SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID
      - SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET
```

Paths must be relative and stay inside their checkout; destinations must be
unique. `variables` writes only those names, one single-quoted `NAME='value'`
line each. Values containing a single quote or line break are refused.
`env_files` is project-specific and cannot be set in defaults.

The copy is the user's tooling acting on the user's files; agent read and edit
deny rules for `.env` files stay in place. It never prints, logs, or records a
value. Each entry reports `copied` or `skipped` with a reason in the command
output, the `env-files` setup event, and the project's `envFiles` state in the
session manifest:

- A destination Git does not ignore in the worktree fails setup before writing.
- A missing source file or missing named variable is `skipped`; setup continues.
- An existing destination is kept and reported `skipped`. Pass
  `--overwrite-env-files` to replace it.
- Written files have mode `0600`.

## Run-time variables

`pnpm secrets:run <project> -- <command> [args...]` runs a command with the
variables its app reads at run time
([ADR-0021](../adr/0021-1password-for-secrets.md)). It is the only interface
projects, docs and agents name for them; the secrets provider's CLI stays
inside `src/workload-secrets.ts`. The project names its references file:

```yaml
secret_references: .env.op   # relative to the checkout the command runs in
```

The command runs in the directory `pnpm` was invoked from (`INIT_CWD`), so run
it from the project checkout with `pnpm -C <harness root> secrets:run`. The
references file holds only blank lines and `NAME=op://<vault>/runtime/NAME`
lines, never values. The token comes from
`~/.config/harness/op/<project>.token` and is set only for the provider's
process; the command itself starts without it. Inherited `OP_*` variables are
dropped. `SIGTERM` and `SIGHUP` are forwarded; Ctrl-C reaches the provider
through the terminal's process group, and the wrapper waits for it to exit. The command refuses, before running anything, when:

- the project is unknown or has no `secret_references`;
- the token file is missing, accessible by group or others (fix with
  `chmod 600`), or inside the harness tree;
- the references file is missing or holds any other line; errors give line
  numbers, not contents.

Error messages never include the token. Each run spends requests from the
account's shared daily service-account allowance, so do not call it in a tight
loop. `secret_references` is project-specific and cannot be set in defaults.

### Project 1Password resources

Every harness project whose app reads run-time variables follows one pattern:

1. **Declare.** The project commits its references file (`.env.op`), one
   `NAME=op://<vault>/runtime/NAME` line per variable, all in one vault named
   after the project, and sets `secret_references` in its project entry. The
   field name always equals the variable name. A project that ignores `.env*`
   adds a `!.env.op` exception to its `.gitignore`; the commit guard allows the
   file only while every line is blank or such a reference.
2. **Initialize.** The owner runs `pnpm -C <harness root> secrets:init <project>`
   from the project checkout, in their own terminal. Each step creates what is
   missing and skips what exists, so it is safe to rerun after adding a
   variable:
   - the vault;
   - the read-only service account `<project>-read`, its token file at
     `~/.config/harness/op/<project>.token` (mode 600) and the token's master
     copy in the owner's Private vault, skipped when the token file exists;
   - the `runtime` item, with an empty concealed field for each missing
     variable;
   - a check that the service account sees only that vault.
3. **Fill.** The owner enters values in the 1Password app. No value passes
   through the command, its output or its arguments.
4. **Run.** Agents and scripts use `pnpm secrets:run <project> -- …`.

The secret guard blocks agent runs of `secrets:init`: it signs in as the owner
and creates a token. `secrets:init` ignores inherited service account, Connect
and session variables, and uses the account `OP_ACCOUNT` selects when you have
several. If the token file cannot be written, it still saves the master copy
and tells you where to copy the token from. It checks the master copy by title
after saving it, and if the copy is missing, it says so and keeps the token file. To replace a lost token file,
revoke the old service account in 1Password, then rerun. Project repositories never call the
provider's CLI themselves; it stays in `src/workload-secrets.ts`.

### Harness run-time variables

The harness is itself a workload, `harness`: its committed `.env.op` names the
vault `harness`, and the owner registers it in
`projects.local.yml`:

```yaml
projects:
  harness:
    remote: git@github.com:joshtsch/harness.git
    purpose: The harness itself, registered for its run-time secrets.
    secret_references: .env.op
```

`pnpm projects` then lists `harness`. `pnpm init:harness` reports it missing
without cloning, and with cloning adds a second clone at `projects/harness`. Run harness scripts from the
harness root or a harness worktree, where `.env.op` resolves. The only consumer
is `pnpm knowledge`, which reads `NOTION_EXPERIENCE_TOKEN`
([knowledge providers](knowledge-providers.md#discovery-retrieval-and-source-set-edits)).
The scoped B2 key, the plan-only HCP token and the shared portfolio Actions
token have no harness consumer, so they are not declared
([ADR-0019](../adr/0019-secret-custody-tiers.md#assignments)).

### Hosted copies

Hosted apps read the platform's own secrets, never 1Password, because the
account's daily request cap is shared
([ADR-0021](../adr/0021-1password-for-secrets.md#hosted-runs-read-copies)).
The owner copies the variables named in `secret_references` with:

```sh
pnpm -C <harness root> secrets:sync <project> --to workers|vercel|hcp|github [--dry-run]
```

Run it from the project checkout, as with `secrets:run`. Each target the
project may receive is declared in `projects.local.yml`; `secret_sync` is
rejected in `projects.yml` and in defaults:

```yaml
secret_sync:
  workers: { worker: my-worker, env: production }  # both optional
  vercel: { environment: production }               # environment required
  hcp: {}                                           # uses hcp_workspace
  github: { repo: owner/name, environment: prod }   # repo required
```

`--dry-run` checks the configuration and references file and prints the
variable names and the target. It makes no 1Password request. A live sync
resolves the workload variables with `op run` and sends them to the platform
on standard input or in an HTTPS request body. The values stay out of
arguments, files, and terminal output.

| Target | Write |
| --- | --- |
| `workers` | `wrangler secret bulk` with a JSON object on stdin, run in the checkout; its `node_modules/.bin` is searched first |
| `vercel` | `vercel env add NAME <environment> --force --yes` per variable, value on stdin |
| `hcp` | HCP Terraform workspace variables API: updates or creates `env` variables with `sensitive = true`, using the owner's HCP Terraform user token and `TFE_ADDRESS` (default `https://app.terraform.io`) |
| `github` | `gh secret set NAME --repo <repo> [--env <environment>]` per variable, value on stdin |

`hcp` uses the project's `hcp_workspace`, in `hcp_organization`, else the
project's own `TF_CLOUD_ORGANIZATION` when the references file declares it,
else an exported `TF_VAR_tfe_organization`. HCP sync accepts the user token
only from the `credential` field of the API Credential item titled
`HCP Terraform` in your 1Password Private vault. It ignores exported
`TFE_TOKEN` values. The sync process reads the token as you through the
1Password app before `op run` resolves the workload variables. It preserves
your `OP_ACCOUNT` selection and drops service account, Connect and session
settings for that read. Only the workload values return through a process
pipe. The owner token stays in the process that reads it and is sent only
in the HCP request's `Authorization` header. A failed vault read stops the
sync before workload resolution or any HCP request. Save the item in the 1Password app
([ADR-0021](../adr/0021-1password-for-secrets.md#custody-tiers)). Name a
variable `TF_VAR_<name>` to use it as a Terraform input. The platform tools run without the synced names in their
environment, so a variable such as `GH_TOKEN` cannot change how they sign in.
Vercel stores `production` and `preview` values as sensitive by default. Its
`development` values stay readable in the dashboard. HCP sync reserves
`TFE_TOKEN`, `TFE_ADDRESS` and `TF_VAR_tfe_organization`. Keep these names out of
the workload references for an HCP sync. The first failing write stops the
run. Each sync spends 1Password requests, so
run it when a value changes, not on every deploy. Agents may run only
`--dry-run`; the secret guard blocks the rest and sends the user to their own
terminal.

## Starting a project's app

`pnpm start <project>` runs a project's app from its main clone
(`projects/<name>`, the `projectRoot` in `pnpm projects --json`). The project
declares how in a `start` block:

```yaml
start:
  install: { command: pnpm, args: [install, --frozen-lockfile] }  # optional
  default: hosted               # mode used without a flag
  modes:
    hosted: { command: pnpm, args: [dev, --hosted] }
    local: { command: pnpm, args: [dev] }
```

Each mode is a `--<mode>` flag, so `pnpm start example --local`
runs the `local` mode. Arguments after `--` are appended to the mode's command:
`pnpm start <project> -- --some-flag`. Mode names are lowercase, and `default`
must name a declared mode. Put the public defaults in `projects.yml`; put
installation-specific modes, or a different `default`, in
`projects.local.yml`, which merges over it. A project registered only in
`projects.local.yml` declares its whole `start` block there. `start` cannot be
set in defaults. A project with no `start` block fails with a message naming
the missing field.

Before starting, the command updates the clone only when it is on its default
branch with a clean worktree: it runs `git pull --ff-only`, then `install`.
Otherwise it prints a warning and starts what is checked out; a failed pull
also warns and skips the install. It never stashes, resets, or switches
branches. A failed install stops before starting. The project's own launcher
reports missing local configuration, such as a git-ignored env file.

## Project setup contract

Every project owns `scripts/setup.sh` at its repository root. The script must be deterministic, idempotent, observable, and usable when the repository is opened in isolation. The harness invokes it from the project root with an explicit phase and standardized session metadata, including project name, issue identity, purpose, worktree path, and harness root.

The harness owns worktree preparation and verification policy. Project setup remains project-owned so each repository can choose its own language, package manager, and tooling.

Session startup owns default-clone synchronization before bootstrap. It fetches
and fast-forwards only clean, safely comparable default branches; it records
`updated`, `current`, or `skipped` and refuses setup when a participating clone
is skipped. The explicit session goal and agent instructions are saved beside
the session manifest. Project setup scripts do not need to rewrite `AGENTS.md`
to receive session intent. See [session lifecycle](session-lifecycle.md#session-goal-and-agent-context).

### Projects with a user interface

A project with a UI sets up Storybook as part of its preferred setup. Stories
render real components from fixture data, without a server, and cover every
state, pseudo-state and variant: data states (empty, loading, error,
permission, phase), interaction pseudo-states (hover, focus-visible, active,
disabled, invalid) and each prop variant that changes how the component looks,
not only the happy path. A play function's simulated hover or click does not
turn on CSS pseudo-classes such as `:hover`, so pseudo-state stories force the
state, for example with a Storybook pseudo-states addon, or reach it for real,
such as keyboard focus for `:focus-visible`. Each story with behaviour has a
play function that asserts what the user sees. Add `storybook`,
`build-storybook` and `test-storybook` package scripts, where `test-storybook` renders every story and runs its play
function. Install Storybook through the project-owned setup, and register
`build-storybook` and `test-storybook` as required `verification` checks so CI
builds the stories and runs their play functions. Keep
rendering separable from data fetching so stories use the same code as the app.
Every UI change follows the [UI stories](session-completion.md#ui-stories) check.
Projects without a UI do not add Storybook. Railbird is the reference adopter.
This applies to registered projects as well as new ones: `pnpm standards local
<project> <path>` warns when a project has a user interface but no Storybook,
using the detection rules in [UI stories](session-completion.md#ui-stories).

## Standards onboarding

Existing entries remain loadable without new fields. `quality.lint` and
`quality.format` remain required to execute local standards checks; applicable
`verification` commands use their existing `required` behavior. Optional failures
are reported separately. Do not replace project tools or invent empty test/build
checks to complete onboarding.

`pnpm standards bootstrap <project> <path>` validates a registered planned
project without resolving the remote or tracker. `pnpm standards local <project>
<path>` runs fresh checks for an existing worktree. Both use the merged project
configuration. No stored fingerprint grants permission to skip validation.
`pnpm standards remote <project>` reports current GitHub enforcement separately;
missing setup remains blocked. See [intake](repository-intake.md#local-scaffold-and-remote-standards-gates)
for scaffold scope, workflow generation, initial publication, and transition to
normal sessions. No command provisions resources across the project inventory.
