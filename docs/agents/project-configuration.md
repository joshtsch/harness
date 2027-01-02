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
- an optional `preview` block for preview apps (see [preview deploys](#preview-deploys));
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

`quality` requires one `lint` command and one non-mutating `format` check, native
to the project's toolchain. A missing or optional entry blocks setup.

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

Other stacks are listed in
[repository intake](repository-intake.md#quality-and-formatting). CI should
require the same checks; the harness runs them in every session worktree.

## Project discovery

Run `pnpm projects` for a readable inventory or `pnpm projects --json` for agent
use. It reads configuration only: each `projectRoot` is the expected clone path,
not proof that it exists.

Optional project-level routing fields describe ownership independently of wikis:

```yaml
projects:
  example-app:
    remote: https://github.com/example/example-app.git
    purpose: Manage appointment scheduling
    topics: [appointments, calendars]
    excludes: [billing, shared agent orchestration]
```

`excludes` describes work outside that project's ownership; it is not a filesystem
ignore list or an access rule. The inventory may be private: use it only within
the authorized task, and do not copy it into tracked artifacts or public issues.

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

To add or change an entry, run `pnpm accounts set <name>` with the flags its usage
prints. It shows the final entry without writing; show that to the user and rerun
with `--write` only after they confirm in chat. To remove an account, delete its
entry and run `pnpm config:backup --replace`.

## Worktree root

The location decision is recorded in [ADR-0002](../adr/0002-isolated-deterministic-worktrees.md#external-root-amendment--october-9-2026).

`HARNESS_WORKTREE_ROOT` is an optional process environment setting; `.env` is not
loaded for it. Unset, it is the sibling `<harness-folder>-worktrees/`. Roots
inside the harness are rejected. Worktrees use `<root>/<project>/<issue-title>/`,
and `git config --get harness.root` from one finds its owning harness. Rerun setup
after relocating the harness.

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

The copy never prints, logs, or records a value, and agent deny rules for `.env`
files stay in place. Setup fails when Git does not ignore the destination, skips
a missing source or variable with a reason, and keeps an existing destination
unless you pass `--overwrite-env-files`.

## Run-time variables

`pnpm secrets:run <project> -- <command> [args...]` runs a command with the
variables its app reads at run time
([ADR-0021](../adr/0021-1password-for-secrets.md)). It is the only interface
projects, docs and agents name for them; the secrets provider's CLI stays
inside `src/workload-secrets.ts`. The project names its references file:

```yaml
secret_references: .env.op   # relative to the checkout the command runs in
```

Run it from the project checkout with `pnpm -C <harness root> secrets:run`. The
references file holds only blank lines and `NAME=op://<vault>/runtime/NAME`
lines, never values. The command refuses to run, and says why, when the project,
token file (`~/.config/harness/op/<project>.token`, mode 600) or references file
is not set up. Each run spends requests from the account's shared daily
allowance, so do not call it in a tight loop.

### Project 1Password resources

Every harness project whose app reads run-time variables follows one pattern:

1. **Declare.** The project commits its references file (`.env.op`), one
   `NAME=op://<vault>/runtime/NAME` line per variable, all in one vault named
   after the project, and sets `secret_references` in its project entry. The
   field name always equals the variable name. A project that ignores `.env*`
   adds a `!.env.op` exception to its `.gitignore`; the commit guard allows the
   file only while every line is blank or such a reference.
2. **Initialize.** The owner runs `pnpm -C <harness root> secrets:init <project>`
   from the project checkout, in their own terminal. It creates the vault, the
   read-only service account and token file, and an empty field per variable,
   skips what exists, and is safe to rerun after adding a variable.
3. **Fill.** The owner enters values in the 1Password app. No value passes
   through the command, its output or its arguments.
4. **Run.** Agents and scripts use `pnpm secrets:run <project> -- …`.

The secret guard blocks agent runs of `secrets:init`: it signs in as the owner
and creates a token. To replace a lost token file, the owner revokes the old
service account in 1Password, then reruns it. Project repositories never call the
provider's CLI themselves.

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

`--dry-run` prints the variable names and target without a 1Password request, and
is the only form agents may run. `src/workload-secrets.ts` and its tests define
how values reach each platform without touching arguments, files, or output.

- `hcp` needs an API Credential item titled `HCP Terraform` in the owner's
  1Password Private vault ([ADR-0021](../adr/0021-1password-for-secrets.md#custody-tiers)).
  Name a variable `TF_VAR_<name>` to use it as a Terraform input. Keep
  `TFE_TOKEN`, `TFE_ADDRESS` and `TF_VAR_tfe_organization` out of the references.
- Vercel `development` values stay readable in the dashboard.
- Sync when a value changes, not on every deploy.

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

Each mode is a `--<mode>` flag, and arguments after `--` go to its command. Put
public defaults in `projects.yml` and installation-specific modes in
`projects.local.yml`. The command updates the clone only when it is clean and on
its default branch; otherwise it warns and starts what is checked out.

## Preview deploys

A project whose host does not deploy previews itself can get a preview app for
each pushed branch. Set it up with the
[`preview-setup` skill](../../harness-skills/preview-setup/SKILL.md), which checks
that the project needs it and that a preview is safe.

```yaml
preview:
  install: { command: pnpm, args: [install, --frozen-lockfile] }  # optional
  deploy: { command: pnpm, args: [preview:deploy] }
  remove: { command: pnpm, args: [preview:remove] }
```

- `pnpm preview:install <project>` adds a `pre-push` hook to the shared hooks
  folder of the project's main clone, which covers all its worktrees. Pushing any
  branch except the default one queues the branch and commit, as refs under
  `refs/harness-previews/` in that clone. Queueing never stops a push. The
  project's own `pre-push` hook still runs first, as `pre-push.project`. A project
  that sets `core.hooksPath` is refused and left as it is.
- `pnpm preview:process <project>` watches that queue until stopped. It deploys
  a queued commit while it is the newest on its remote branch, drops one that has
  not been for ten minutes, and removes the preview of each branch that has left
  the remote. `--once` stops when nothing is left to do, so it leaves commits
  a newer push replaced for a watching run to drop. `--dry-run` prints the
  commands without running them. Failed work is retried only after a restart.
  A commit that reaches the branch without a push from this clone, such as through
  GitHub's **Update branch**, gets no preview until the next push from it.

### Command contract

The processor runs one command at a time, without a shell, a terminal or a time
limit. Each runs in its own temporary checkout of the remote's newest default
branch, never of the pushed branch.

- `deploy` gets the branch and the full commit as two extra arguments. That commit
  is already in the checkout's Git objects. On success it exits 0 and prints the
  preview's `http(s)` address as its last line of stdout. Progress and errors go to
  stderr.
- `remove` gets the branch as one extra argument, and runs only once the branch
  has left the remote. It succeeds when there is nothing to remove, because every
  deploy that branch had may have failed.
- **No branch code on this machine:** neither command builds or runs the pushed
  branch's code here, even with the key removed from its environment, because a
  process can read the environment of the same user's other processes. The build
  runs elsewhere without the key, such as in a hosted CI job, and `deploy` uploads
  its output with code from the default branch.
- Both treat the branch name as untrusted input, and refuse any target that is not
  a preview.
- Each branch gets its own target: `feature/a` and `feature-a` must not share one,
  or removing the first deletes the second's preview.
- The key stays out of their output.

### The deploy key

The owner starts the processor in their own terminal through their own secrets
command and approves the key there. The key lives only in that process's
environment while it runs. Keep it where only the owner can approve its use,
never in the project's run-time vault: agents may run `pnpm secrets:run`, which
reads that vault without asking.

Only `deploy` and `remove` receive the processor's environment; Git and `install`
get a short list of ordinary variables. One processor serves one project, so no
project sees another's key.

The processor refuses to run without a terminal, and the secret guard blocks
Claude Code from starting it; agents may use `--dry-run`. Both catch mistakes, not
an agent set on evading them. The owner's approval is what protects the key.

## Project setup contract

Every project owns `scripts/setup.sh` at its repository root. The script must be deterministic, idempotent, observable, and usable when the repository is opened in isolation. The harness invokes it from the project root with an explicit phase and standardized session metadata, including project name, issue identity, purpose, worktree path, and harness root.

The harness owns worktree preparation and verification policy. Project setup remains project-owned so each repository can choose its own language, package manager, and tooling.

Project setup scripts do not rewrite `AGENTS.md` to receive session intent; see
[session lifecycle](session-lifecycle.md#session-goal-and-agent-context).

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
<project> <path>` warns when a project has a user interface but no Storybook.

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
