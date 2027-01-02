# Repository intake

Use this workflow when a request requires creating, adopting, or changing a
repository. Shared account configuration in a repository, such as GitHub community
defaults, is still project work.

Before intake, when the task's owning project is unclear or several projects
could fit, use the [project-discovery skill](../../harness-skills/project-discovery/SKILL.md)
and `pnpm projects --json`. Verify likely owners before proposing a new project.
Discovery may conclude that the task needs no repository; incomplete metadata
or inaccessible sources leave the choice unresolved.

## Resolve ownership and register

1. Start at the harness root. Inspect the merged project inventory and classify
   every repository the session may modify. The harness itself follows
   [Harness contribution workflow](contributing.md).
2. Use read-only discovery to determine whether the target remote and managed
   clone exist. This inspection may precede registration. Resolve ambiguous
   ownership with the user before writes.
3. Reuse an existing project entry, or register the durable project in
   `projects.yml` or the ignored `projects.local.yml` overlay. Keep private
   metadata in the local overlay. A logical project name may differ from the
   remote repository name; use the remote and tracker fields for that identity.
4. Validate the merged configuration and record the selected project, repository,
   and purpose in ignored `docs/.scratch/`. Registration must be valid before
   repository provisioning, issue creation, branches, or worktrees.
5. For a project using Terraform, set `hcp_workspace` to its unique HCP workspace
   name in the project entry. Set private `hcp_organization` only as permitted
   by the [infrastructure organization policy](infrastructure.md#state-and-execution).
   After registration, give the user `pnpm hcp:projects plan` to run from the
   harness root in their own terminal; agents never run it
   ([data safety](data-safety.md#secret-custody-tiers)). Review the complete
   control-plane plan they report back. They run `pnpm hcp:projects apply`
   only when its workspace changes are approved. The
   command derives the full list from merged configuration and persists it in
   HCP; do not edit the list separately in the HCP UI. A project without
   `hcp_workspace` receives no workspace.

## Prepare the repository

### Quality and formatting

During onboarding, inspect the repository's language and existing toolchain,
then retrieve applicable user preferences with
`pnpm decision-memory get --category code-quality --user local`. Treat a fresh
preference as a recommendation and ask the project owner to confirm the lint
and format preset or choose a custom one. An existing toolchain does not cancel
an applicable preference; explain the recommended change and ask before
replacing tools. When there is no applicable preference or established
toolchain, offer a stack-native preset. For JavaScript/TypeScript, use an
applicable user preference; otherwise, offer [ESLint](https://eslint.org/docs/latest/use/command-line-interface)
and [Prettier's check mode](https://prettier.io/docs/cli/#check), invoked through
the project's package manager (for example, `pnpm exec eslint .` and
`pnpm exec prettier . --check`). For Python, [Ruff](https://docs.astral.sh/ruff/linter/)
provides linting plus a [formatter](https://docs.astral.sh/ruff/formatter/)
with a non-mutating `--check` mode. For other stacks, prefer the existing
ecosystem formatter and linter or ask the owner to choose a supported project
tool. Do not add dependencies or rewrite existing style without the owner's
choice.

When the applicable preference recommends Biome, recommend it for both Node
linting and formatting. Configure `quality.lint` with Biome's lint command and
`quality.format` with its format command, without write flags. Biome also offers
a combined `check` command; see its [CLI guide](https://biomejs.dev/reference/cli/)
for commands and CI usage.

Set explicit formatting rules in the project's configuration, add repeatable
lint and non-mutating format-check commands, and run both in the project's CI.
Record those exact commands under the project's `quality.lint` and
`quality.format` fields in the merged harness configuration. Both checks run as
required gates in each harness session; a project missing either command cannot
start a session until onboarding is complete. See
[project configuration](project-configuration.md#project-configuration) for the
command schema and enforcement behavior.

### Environment file ignores

Every project repository ignores all env files (`.env`, `.env.*` and `*.env`)
at any depth and keeps its committed example. Its `.gitignore` includes at
least:

```gitignore
.env
.env.*
*.env
!.env.example
```

`pnpm standards local` and `bootstrap` fail when a `.env`, `.env.*` or `*.env`
file at the root or in a subdirectory is not ignored, when `.env.example` is ignored, or when an
[`env_files`](project-configuration.md#worktree-env-files) destination is not
ignored. They also fail on a tracked file whose name the ignore rules cover,
and name it without untracking it. Ask the owner before untracking; the file may
hold credentials that need rotation. The check never edits the repository. Add
the missing lines in the project's issue-bound worktree and land them through
its change request. `standards prepare` writes these lines into new scaffolds.

### Preview apps

Once the project's managed clone exists, run the
[`preview-setup` skill](../../harness-skills/preview-setup/SKILL.md). A project
with nothing to deploy, such as a wiki or library, or one whose host already
deploys previews, needs no setup: record which in the intake notes and continue.
When the app or its deploy command does not exist yet, file an issue in the
project's tracker to run the skill once it does.

### Clone and remote state

Choose the path from observed state:

| State | Next action |
| --- | --- |
| Registered project with a managed clone | Reuse the clone and enter session setup. |
| Existing remote without registration | Register and validate it, then clone through the harness. |
| Registered project with a missing clone | Run `pnpm clone <project-name>` from the harness root. |
| GitHub remote does not exist | Register and validate its planned identity, then create it with `gh repo create`. |
| Other remote does not exist | Register its planned identity, then follow that provider's provisioning policy. |

Existing clones retain their contents and history. Verify their identity before
reuse. Keep normal implementation in the project's managed checkout under the
[external worktree root](project-configuration.md#worktree-root).

For a new GitHub repository, register and validate its planned identity, complete
the local standards gate below, then use `gh repo create` for repository creation. Repository creation is part of
project intake; Terraform is not the repository-provisioning path. Run the
[Terraform coverage gate](infrastructure.md#terraform-coverage-gate) for
separate infrastructure resources needed by the project, such as hosting,
databases, or shared platform workspaces; static hosting follows the
[static hosting default](infrastructure.md#static-hosting-default).
Registration of a planned remote does not require that it already exist.

Bootstrap is limited to repository metadata and the setup contract needed to
establish the remote and its initial default branch. Record the operation and
recovery state in scratch while the new tracker is unavailable. Once the remote
exists, establish its managed clone under `projects/`, then create its
originating issue before feature implementation. Enter
[Session and worktree lifecycle](session-lifecycle.md) for setup, an issue-bound
worktree, implementation, verification, review, and a change request. Requested
feature content, including a PR template, belongs in that worktree.

## Resolve blockers within the selected path

Run required provider initialization before implementation. If initialization,
tracker access, state access, or tooling fails, resolve that setup failure or
report the exact blocker while preserving prepared work. A failed setup gate
provides no authorization to bypass registration, use a different provisioning
transport, or edit a main clone.

The legacy `pnpm create:project` live and `--resume` paths are disabled before
filesystem changes or external commands. Its fresh `--dry-run` checks inputs,
merged configuration, local conflicts and GitHub availability; it does not
provision, register or save recovery state. Use the registration-first steps
above for new projects.

For an interrupted legacy creation, preserve its existing checkout and
`docs/.scratch/project-creation/<name>/state.json`. Inspect the actual local
repository, remote and merged registration before choosing the matching intake
path. Saved state records historical progress; it does not authorize rerunning
provisioning or pushing. Register and validate any missing planned identity
before continuing. Do not reset or overwrite an existing checkout to restart.
Follow the infrastructure policy for separate resources; missing access is not
a coverage gap.

## Local scaffold and remote standards gates

The registered `remote` is a planned identity; it need not exist for local work.
Run these commands from the harness root. They load and validate the merged
configuration without provider calls during local preparation or validation.
Dependencies must already be available before offline verification.

```sh
pnpm standards prepare <project> <empty-repository-path>
pnpm standards bootstrap <project> <repository-path>
```

`prepare` initializes Git and a minimal README, ignore file, and setup contract.
It never replaces existing files or chooses lint/format tools. Configure the
owner-approved quality commands and applicable `verification` checks, implement
the project-owned setup script, and install dependencies before validation.
An empty scaffold needs lint and non-mutating format checks of its setup/config
files; tests, typechecking, and builds belong in `verification` when applicable.
Absent verification checks are not reported as passed.
For a project with a UI, add Storybook once the first UI lands; see
[projects with a user interface](project-configuration.md#projects-with-a-user-interface).

`bootstrap` independently executes the configured checks every time. Missing
checks, unavailable executables, required failures, or repository mutations fail
validation. It accepts only setup/quality metadata on the initial default branch
with at most one commit. Its fixed scaffold file list includes common tool
configuration, `scripts/setup.sh`, `scripts/quality.<extension>`, and the standards
workflow. Unsupported scaffold files need the normal issue/worktree workflow;
never hide features inside allowed metadata. This exception does not authorize
feature implementation, a PR template, or changes to an existing project.

To prepare verified GitHub CI, run:

```sh
pnpm standards workflow <project> <repository-path>
```

This creates `.github/workflows/standards.yml` without overwriting a workflow.
It runs the project-owned bootstrap setup, lint, format, and verification commands
in Ubuntu CI on the runner the `CI_RUNNER` repository variable selects, falling
back to `ubuntu-latest`; see [CI runners](#ci-runners). Setup must install the chosen toolchain and dependencies. Review
all generated content for publication suitability. Commands must use scripts or
environment references rather than credentials or GitHub expressions. Existing
custom workflows remain intact; adapt onboarding explicitly when the generated
contract does not fit. No framework or tool is installed by this command.
It runs on pushes to the default branch and on pull requests, once per commit:
a newer push to a pull request branch cancels its older run. Each
default-branch commit gets its own concurrency group, so its run is never
cancelled, because it verifies the merge where CI is advisory. Changing the
generated workflow means regenerating it in onboarded projects; see
[Local gate proof](#local-gate-proof).

After local validation and authorized empty-remote creation, commit the reviewed
scaffold, attach the exact registered remote as `origin`, and publish through:

```sh
pnpm standards publish <project> <repository-path>
pnpm standards remote <project>
```

`publish` reruns local checks without trusting hooks or saved success, checks
clean content and planned remote identity, scans the initial commit, requires an
empty remote, then pushes only the initial integration branch. An existing ref
closes bootstrap publication. This handles initial setup without a pre-existing
issue or PR. Once published, establish the managed clone, create the originating
issue, and use normal issue-bound sessions and external worktrees.

`remote` is read-only. It verifies the current integration commit's exact remote
workflow against current project commands, a successful push run and required
steps, and strict branch protection requiring `Project standards`, including
administrators. YAML alone, old successful runs, missing protection, skipped
checks, permission failures, or service failures cannot establish enforcement.
Only `remotely-enforced` confirms these checks; other results exit nonzero with
sanitized next steps. Other providers are explicitly unsupported. Ruleset-only
and custom workflow setups remain blocked pending a supported verifier.

Local readiness and remote readiness are separate. Use `standards local` for
fresh local verification in an existing issue-bound worktree. Neither local
validation nor session setup proves remote enforcement. Re-run `standards remote`
after changes to commands, CI, integration content, or protection. Keep missing
provider access and unsupported protection explicit. Complete the Terraform
coverage gate before any protection write; this verifier never writes settings.

### Advisory and required CI

CI is required when the default branch's protection requires its checks, as
`standards remote` verifies. CI is advisory when it cannot be required: on
GitHub's Free plan, private repositories' branch protection and rulesets APIs
return 403, and any repository can simply have no required checks. Check with
`gh api repos/<owner>/<repo>/branches/<branch>/protection`: a 403, a 404
"Branch not protected", or a response without `required_status_checks`
contexts means advisory; required contexts present means required.

- Required CI: merge once the paired review is clean and the required checks
  pass.
- Advisory CI: merge once the paired review is clean and the local gates
  passed, without waiting for the PR's CI runs. The default-branch run after
  the merge verifies it; a red run opens a fix-forward issue, and new work
  waits until the default branch is green.

In both cases read CI from `gh pr checks`. The combined commit status reads
`pending` when a commit has check runs but no commit statuses, which is not a
queued run.

## CI runners

Public repositories use GitHub-hosted runners: they cost no Actions minutes, and
a self-hosted runner there would run fork pull request code on the host. Private
repositories bill hosted minutes, so prefer a self-hosted runner for them:

```sh
pnpm ci-runner start <owner/repo> [--docker]
pnpm ci-runner stop <owner/repo>
```

`start` refuses repositories that are not private. It builds the image in
`infrastructure/ci-runner/` (the Actions runner plus Node and Corepack, matching
what `ubuntu-latest` preinstalls) and runs one Linux container per repository
under Docker, restarting with Docker. `stop` deregisters the runner, through the
API if the container is gone, and removes the container; it skips the visibility
check so a repository that turned public can still be cleaned up. Jobs need Docker running on the host; by default the container has no
Docker engine. The runner, and the `--docker` engine, are each capped at 4 CPUs
(fewer when Docker has fewer) so a job leaves the host usable; `start` on an
existing runner applies the cap.

`--docker` adds the `docker` label and a dedicated Docker-in-Docker engine for
jobs that run `supabase start`, `container:` images, or `docker buildx`. Job
ports are reachable on `localhost`, and `_work` and `externals` share volumes
with the engine so `container:` jobs and bind mounts resolve. A job-started hook
returns `_work` to the runner user, because `container:` jobs run as root and the
runner, unlike a hosted one, is reused between jobs. The runner never
gets the host socket: the host engine runs developers' local stacks, and a CI
job with the same Supabase project id would reuse and then wipe them. The
engine is privileged, so any job controls the Docker VM, including the host
folders Docker shares; use `--docker` only for private, owner-only
repositories. The runner container name comes from the repository, so switching
modes means `stop` then `start`. The runner shares the engine's network, so after
Docker restarts, rerun `pnpm ci-runner start <owner/repo> --docker` to reconnect
it. The engine keeps its images and build cache; reclaim space with
`docker exec ci-runner-<owner>-<repo>-docker docker system prune`. On an arm64
host the runner is arm64, unlike hosted x64 runners.

Route jobs to it with the repository variable `CI_RUNNER=self-hosted`, which
generated standards workflows read; delete the variable to fall back to hosted
runners when the host is offline. Custom workflows adopt the same
`runs-on: ${{ vars.CI_RUNNER || 'ubuntu-latest' }}` expression. Changing the
generator changes the expected workflow, so regenerate an existing
`standards.yml` before rerunning `standards remote`.

Terraform coverage: the GitHub provider has no resource for repository runner
registration, so `pnpm ci-runner` is the scoped fallback. `CI_RUNNER` is covered
by `github_actions_variable`; manage it in the project's Terraform root when it
has one.

## Local gate proof

A pull request whose checks already passed locally can skip repeating them in
CI. It is off by default: a repository opts in with the repository variable
`LOCAL_GATES=allow`, and each commit still runs every check unless it was
attested. From a clean, committed issue-bound worktree, run:

```sh
pnpm standards attest <project> <worktree-path>
```

It reruns `standards local` fresh (never a saved result), refuses uncommitted or
untracked changes and checks that edit the tree, pushes `HEAD` to its branch on
the registered `origin`, then posts a `Local standards` commit status on that
SHA. The commit SHA fixes the tree, so any new commit needs a new attestation.

The generated `standards.yml` starts with a `Local standards proof` step. On a
same-repository pull request in an opted-in repository it reads the head commit's combined
status, retrying for about 15 seconds because the status lands just after the
push. A `success` skips setup and every check, and the `Project standards` job
still reports success to branch protection. A missing, failed, or unreadable
status, or a network error, runs every check. Fork pull requests always run
every check. Pushes to the default branch always run every check, so
`standards remote` still verifies real runs. Custom and security workflows are
never touched. Strict branch protection keeps the attested head current with
the base branch.

The proof step still needs a runner for a few seconds; it saves the check time,
not the queue wait. Posting a commit status needs repository write access or a
token granted commit-status write, so treat any such token as able to skip
these checks. `standards remote` compares `standards.yml` byte for byte with
the generated workflow, so every onboarded project must regenerate it, even
with local gates off, before `standards remote` passes again. `standards attest`
refuses the default branch. The harness's own
`Harness quality` workflow uses the same step through `pnpm attest`; see
[contribution workflow](contributing.md#executable-ci-and-required-checks).
`LOCAL_GATES` is covered by `github_actions_variable`; manage it in the
project's Terraform root when it has one.
