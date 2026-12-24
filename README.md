# Personalized Agent Coding Harness

The harness improves its own workflows and coordinates agent work across independent Git repositories. It keeps sessions resumable through setup, handoffs, verification, review, and recovery. It carries reusable practices between projects while each retains ownership of its code and decisions. The harness owns orchestration, not project code.

Public defaults live in `projects.yml`; installation-specific projects belong in ignored `projects.local.yml`. Projects are cloned under ignored `projects/` and worked on exclusively through isolated worktrees outside the harness tree.

Start at the repository root and read [AGENTS.md](AGENTS.md) for workflow routing. Domain vocabulary lives in [GLOSSARY.md](GLOSSARY.md); durable workflow guidance lives under [docs/agents/](docs/agents/).

Infrastructure changes follow [Terraform-first management](docs/agents/infrastructure.md): use Terraform when provider coverage exists, keep shared state remote and locked, and record why any manual fallback was necessary.
For Next.js deployment policy, see [deployment guidance](docs/agents/tooling.md#deployment).

Repository-owned infrastructure is defined in [`infrastructure/`](infrastructure/).
The HCP control plane in [`infrastructure/hcp/`](infrastructure/hcp/) is managed
by the manually created `platform-bootstrap` workspace, which does not manage
itself. See [infrastructure management](docs/agents/infrastructure.md) for the
workspace policy.

Initialize the harness before starting a session with `pnpm init:harness` for
Codex, `pnpm init:harness --provider gemini` for Gemini, or
`pnpm init:harness --provider claude` for Claude Code. This runs
the configured environment checks, restores project skills from `skills-lock.json`,
and checks their capability policy. For Codex sessions, it also verifies the
plugins in `.codex/plugins.yml`. For Gemini sessions, it verifies that Gemini
loads `AGENTS.md` through `.gemini/settings.json`, enables canonical project
skills, and disables noncanonical or unavailable ones. For Claude Code sessions,
it verifies that `CLAUDE.md` imports `AGENTS.md`, links canonical project skills
into ignored `.claude/skills/`, removes harness-created links for skills
that are no longer enabled, and verifies the plugins enabled in
`.claude/settings.json`.
The save skill lock entry uses a repository clone URL and a separate `ref` for
`codex/5-save-session`; GitHub tree URLs cannot distinguish that branch's slash
from a skill subdirectory in the Skills CLI. The approved Codex plugins are
`ponytail@ponytail`, `vercel@openai-curated-remote`, and
`supabase@openai-curated-remote`. Installed plugin identifiers must match the
manifest; initialization reports installation guidance when one is missing.
Plugin inventories can use up to 8 MiB per stdout/stderr stream. Larger output
fails verification with a bounded-capture diagnostic; command failures do not
reproduce inventory contents. See [skill and plugin guidance](docs/agents/skills-and-plugins.md#skill-inventory-and-plugins).
The policy lives in `capabilities.yml` and
`agent-policy.yml`; it records one canonical project skill per capability and
explicit Codex and Gemini support. Inspect a route with
`pnpm capabilities route codex lean-build` or
`pnpm capabilities route gemini project-discovery`. Run `pnpm capabilities check`
after changing the skill lock or policy. Add `--json` to a route command for a
redacted selection output. After using a capability, record its usage without
prompts or transcripts with `pnpm capabilities record codex lean-build`.
The same command records modes, for example `pnpm capabilities record codex caveman`.
For implementation tasks, `pnpm capabilities decide codex "fix a regression"`
selects a work shape from declared triggers and reports ambiguity for review.

## Public configuration boundary

`projects.yml` contains safe public defaults only. Add repositories you are
authorized to access to ignored `projects.local.yml` before running a session.
The local file uses the same schema and overrides public scalar values; local
lists replace public lists.
Keep private repository names, account identifiers, external resource IDs, CRM
records, and personal project descriptions out of tracked files. Use environment
variables for external IDs and keep credentials outside the repository.

Check host prerequisites directly with `pnpm check:prereqs`. The check covers
Git, Node.js, pnpm, npx, the selected agent CLI, `age`, and the Bitwarden CLI. It only checks
that each command is available; it does not unlock Bitwarden or contact an
account. `pnpm init:harness` runs the same check before other initialization
stages, and `pnpm setup:session` runs it before resolving the session issue.

Initialization also validates the merged project configuration and reports each
clone as `existing` or `missing`. Plain init leaves project repositories
unchanged and shows a restore command when clones are missing. Run
`pnpm init:harness --clone-projects` to clone all missing configured projects
into ignored `projects/`; add `--provider gemini` or `--provider claude` when
using Gemini or Claude Code.
Existing clones are preserved. Failed clones or invalid destinations are
reported per project and make initialization exit nonzero. See
[clone restoration and retries](docs/agents/session-lifecycle.md#initialization-and-project-clones).

Start an issue-bound session with `pnpm setup:session --goal "Expected outcome" <project> <issue-number>`.
Both `pnpm worktree` and `pnpm setup:session` default to the sibling
`<harness-folder>-worktrees/`. Set `HARNESS_WORKTREE_ROOT` in the process
environment to choose another external root. See [configuration](docs/agents/project-configuration.md#worktree-root)
and [existing worktree migration](docs/agents/session-lifecycle.md#existing-worktrees).
Set `HARNESS_AGENT_PROVIDER=gemini` to check Gemini CLI during setup.
The harness resolves the issue title through the configured tracker before it
clones or creates worktrees. For untracked work, use
an issue in the configured tracker first; implementation sessions do not have
an exploratory bypass.

Session startup fetches participating clean default clones and fast-forwards
them when safe. It reports each as `updated`, `current`, or `skipped` with a
reason. Dirty, ahead, divergent, and nondefault clones are preserved; a skipped
clone stops preparation before bootstrap or worktree creation.
`--refresh` remains accepted for older invocations; refresh now happens on every
session start. Standalone `pnpm worktree` still requires an explicit refresh.

The required goal is distinct from the issue-derived purpose. Supply one line
of at most 1000 characters without secrets or PII. The goal is stored in
`docs/.scratch/setup/<session-id>/session.json` and the adjacent generated
`AGENTS.md`. Load that session file alongside the harness and project instructions
when starting agent work; the manifest points to it and successful setup prints
its path. Project-owned `AGENTS.md` files are preserved.

Create a worktree for a new or existing branch with:

```sh
pnpm worktree --refresh --branch feature/follow-up --base feature/first-change <project> <issue-key> "Follow-up change"
```

`--branch` selects the branch; without it, the issue key and title determine the
name. An existing origin branch is tracked, and an existing local branch keeps
its commits. `--base` accepts an origin branch name, optionally prefixed with
`origin/`, and defaults to the project's default branch for new worktrees.
The harness records it as `branch.<branch>.harness-base` in the project's Git
configuration. Reuse reads that value and refuses a conflicting explicit base.
`--refresh` fetches origin with pruning so deleted bases are detected. Without
refresh, checks use the available remote-tracking refs. See
[branch and base lifecycle](docs/agents/session-lifecycle.md#worktree-branches-and-bases).

Run `pnpm start <project>` to update a project's main clone and start its app
with the command it declares; see
[starting a project's app](docs/agents/project-configuration.md#starting-a-projects-app).

Use `pnpm projects --json` to inspect the merged project inventory before choosing
an owner for a task. The [project-discovery skill](harness-skills/project-discovery/SKILL.md)
checks likely project boundaries and distinguishes new-project candidates from
missing evidence or tasks that need no repository. Optional project-level
`purpose`, `topics`, and `excludes` metadata are documented under
[project discovery](docs/agents/project-configuration.md#project-discovery).

Before opening that issue, classify every repository the session may modify and
register durable projects in `projects.yml` or ignored `projects.local.yml`.
This includes durable external skill-source repositories; one-off dependencies
and temporary checkouts remain outside the project inventory.

Use `knowledge-routing` to select an authoritative source and `harness-memory`
to work with a selected vault. For a new vault, consider Notion and a repository
through [destination selection](docs/agents/harness-memory.md#vault-destination-selection)
before provider-specific setup. Repository discovery and Notion access retain
their separate workflows.

## MCP servers

Codex MCP configuration for this harness lives in [.codex/config.toml](.codex/config.toml).
When adding or migrating a server, keep project-scoped configuration in the
relevant repository’s `.codex/config.toml`; use `~/.codex/config.toml` only for
explicitly user-wide setup. Codex does not read root `.mcp.json`; that file is
the Claude Code project MCP configuration and mirrors the harness-level servers in
`.codex/config.toml`. Update both files together. Authentication and credentials
remain outside Git.

Before closing a session, follow [Completing a Session](docs/agents/session-completion.md)
to verify issue links, review, change requests, merges, and synchronized local
`main` branches. That workflow also inventories the harness and affected child
wikis and ingests durable research or decisions into the correct wiki.

## Portable session continuation

Use the `save` skill to capture a handoff, decisions, and outputs. The CLI
stores encrypted artifacts in Supabase so another session or machine can resume
the work.

Maintain an optional ordered todo list as a JSON array and pass it with
`--todos <file>` to `pnpm save`. Each item has a stable `id`, a single-line
`title`, a `status` of `open` or `completed`, and an optional HTTPS `reference`.
Edit the JSON array to add, reorder, complete, or reopen items, then update it
with `pnpm continuation:todos -- --session-key <key> --todos <file>` (or pass
`--checkpoint-file <file>` for an active resumed claim). Saves append an
encrypted revision using the session's existing compare-and-swap check, so a
stale or concurrent update fails instead of replacing newer state. Save,
todo-update, and resume responses include the first remaining open item as `nextTodo`; when
none remain, the ordered list is complete. Todo titles and references pass the
same sensitive-content and transcript checks as other continuation artifacts.

### Set up saving

1. Install the harness dependencies with `pnpm install --frozen-lockfile` and
   make the `age` executable available. Provision the continuation backend using
   [the repository infrastructure guide](infrastructure/README.md), then
   apply the checked-in [continuation migration](supabase/migrations/20261004040031_continuation_state.sql),
   [artifact revision fix](supabase/migrations/20261006222000_continuation_artifact_revision_advancement.sql),
   [session todos migration](supabase/migrations/20261012000000_continuation_session_todos.sql),
   and [session label migration](supabase/migrations/20261106000000_continuation_session_label.sql)
   in order through your database deployment workflow. Terraform provisions the project;
   the migration installs the tables and RPC functions used by the CLI.
2. Configure the five settings below through your external secret store or an
   ignored local `.env`. Reuse the same backend, shared key, and age identities
   on each machine. Generate the shared key once from at least 32
   cryptographically random bytes and store its canonical base64 value in
   external custody. Changing it changes the derived session, artifact, and
   project-record keys.

   | Variable | Required value |
   | --- | --- |
   | `HARNESS_CONTINUATION_SUPABASE_URL` | The HTTPS project URL for the continuation backend. |
   | `HARNESS_CONTINUATION_SUPABASE_SERVICE_ROLE_KEY` | Its service-role key, supplied from external secret custody. |
   | `HARNESS_CONTINUATION_KEY_BASE64` | The shared key encoded as canonical base64, representing at least 32 random bytes. |
   | `HARNESS_SECURE_AGE_RECIPIENTS` | Comma-separated, distinct primary and recovery public age recipients. |
   | `HARNESS_SECURE_AGE_IDENTITY` | The path to a protected age identity file outside the repository. Save needs it for the retry queue; resume uses it for decryption. |

   Use the existing primary and recovery custody notes described in
   [secure document storage](docs/agents/secure-documents.md). Keep the private
   identity file restricted to its owner. Supply the file path, rather than its
   private key, as `HARNESS_SECURE_AGE_IDENTITY`.
3. If using a local `.env`, create it from [the example file](.env.example)
   without replacing an existing file, then fill in the values privately:

   ```sh
   test -f .env || cp .env.example .env
   chmod 600 .env
   ```

   Leave optional overrides commented or unset when using their defaults. If
   you copied an older template, remove empty `HARNESS_SECURE_DOCUMENTS_DIR`
   and `HARNESS_BITWARDEN_SESSION_FILE` assignments before loading it: empty
   paths override the protected storage and session-file defaults.

   Keep `.env` outside Git. Use shell-compatible `KEY=value` assignments and
   quote values containing spaces. The CLI reads exported process environment
   variables; it does not load `.env` automatically. Load a trusted `.env` into
   the shell before running the commands:

   ```sh
   set -a
   . ./.env
   set +a
   pnpm continuation:list
   ```

   The list command checks backend access without creating or claiming a
   session. It does not validate encryption keys. Start your agent from the
   configured environment as well; a separate terminal or an already running
   app does not inherit these exports. Keep the service key and shared key out
   of agent prompts and logs.

### Save and resume

The `save` skill prepares the artifacts and invokes the CLI. To invoke it
directly, retain the source notes or session context for retry and create
disposable handoff and decisions copies in a private temporary directory. Run
this command from the harness root:

```sh
pnpm save -- --handoff <handoff-file> --decisions <decisions-file>
```

Remove the plaintext input copies after the command finishes, including when
it fails. A failure before `saved` or `queued` may leave no persisted copy;
fix the configuration and recreate inputs from the retained source context
before retrying. A `saved` response includes the opaque `sessionKey`; retain
that key to resume on another configured machine or provider. A `queued` response is an
encrypted local retry intent and cannot yet be resumed. Once the backend is
reachable, run `pnpm continuation:flush` and confirm it succeeds before
resuming.

Add `--label <text>` to name the session in `pnpm continuation:list`, for
example its goal. The label is the only plaintext session field: it is stored
unencrypted in the manifest, limited to one line of 80 characters, and rejected
when it looks like a credential or personal information. Later saves keep the
label unless they pass a new one; a label cannot be removed.

Use `--projects-local <file>` to sync portable project metadata. Resume with
`pnpm resume -- --session-key <key>`, list sessions with
`pnpm continuation:list`, renew a claim with
`pnpm continuation:renew -- --checkpoint-file <file>`, and resolve or supersede
one with `pnpm continuation:close`. Hydrate project metadata with
`pnpm continuation:projects -- --output projects.local.yml`.

Local resume checkpoints are age-encrypted at rest.
Resume returns decrypted artifacts to the active provider in its command result;
the local checkpoint retains only the encrypted claim data. Keep all credentials
outside Git. Run
`pnpm save:audit -- --session-key <key> --report <file>` for a review-only
session audit. The storage, encryption, lifecycle, and retry rules are in
[ADR-0015](docs/adr/0015-supabase-only-session-state.md).

The database contract tests live under `supabase/tests/database/`; run them
with `supabase test db` against the local Supabase stack (Docker required).

For repository creation or adoption, follow [Repository intake](docs/agents/repository-intake.md).
Register and validate the project first, then provision or clone it through the
harness lifecycle. Keep implementation in a managed worktree.

`pnpm create:project` supports only a fresh `--dry-run`. It checks inputs,
merged configuration, local-path conflicts and GitHub repository availability
without creating a repository or saving configuration or recovery state.
Live and `--resume` calls fail before any filesystem changes or external
commands. Existing recovery artifacts are preserved. Follow
[Repository intake](docs/agents/repository-intake.md) to register and validate
first, then provision or recover a project through the supported workflow.

## Secure records

The default local secure-record directory is `.secure-documents/`. Records are
encrypted individually with the external `age` CLI and remain outside Git.
The secure-record commands require explicit authorization and external key
configuration:

```text
pnpm secure:init
pnpm secure:login
pnpm secure:custody -- setup
pnpm secure:custody -- drill
pnpm secure:custody -- export --output <recovery-export.age> --recipient <age-recipient> --confirm-export
pnpm secure:custody -- import --input <recovery-export.age> --identity <age-identity-file> --confirm-import
pnpm secure:migrate -- --record-id <record-id> --input <plaintext-markdown-file> --confirm-delete-plaintext
pnpm secure:migrate-1password
pnpm secure:rotate -- rotate --record-id <record-id> --confirm
pnpm secure:rotate -- cleanup --record-id <record-id> --confirm
pnpm secure:list -- --authorize --actor harness
pnpm secure:read -- <record-id> --authorize --actor harness
pnpm secure:write -- <record-id> --input <temporary-markdown-file>
```

`secure:init` creates or validates an `age` identity outside the repository and
prints session-local exports for the identity path and public recipient. It
never prints the private key. After writing a record, read it back successfully
before removing any plaintext source. New writes require the comma-separated
`HARNESS_SECURE_AGE_RECIPIENTS` value containing both primary and recovery
recipients.
Custody notes and secure records live in the owner's 1Password `Private`
vault by default. Commands reach them through `op` with desktop app
integration, so each use asks for the owner's unlock; a service account token
in the shell is ignored. Until the move is confirmed, set
`HARNESS_CUSTODY_PROVIDER=bitwarden` to keep using Bitwarden; then
`secure:custody`, `secure:migrate`, and `secure:rotate` accept an explicit
`HARNESS_BITWARDEN_SESSION`/`BW_SESSION` or interactively unlock Bitwarden for
that command only, and the session stays in memory. Run
`pnpm secure:migrate-1password` once to copy both custody notes and every
record from Bitwarden to 1Password and verify each copy with both identities;
the Bitwarden copies stay until you confirm cleanup.
`secure:custody`, `secure:migrate`, and `secure:rotate` run the disposable
recovery drill before real records are touched; migration additionally requires
dual recipients, verification with both identities, and explicit
`--confirm-delete-plaintext` before removing a plaintext source.
With the Bitwarden override, when the visible Codex terminal is the only
interactive shell, run `pnpm secure:login` there once. It stores the short-lived session in a
user-scoped, permission-restricted temporary file outside the repository so
subsequent secure commands can reuse it without copying the token between
terminal tabs.
Secure-record writes encrypt the note with the configured age recipients and
store that ciphertext in a custody store Secure Note named
`Harness Secure Record: <record-id>`; local `.md.age` files remain as a
compatibility mirror. Reads and lists prefer the custody store and fall back to local
records that have not been migrated yet.

See [secure document storage](docs/agents/secure-documents.md) for environment
variables, scope, and privacy rules. Use [.env.example](.env.example) as the
names-only template; never commit `.env` or resolved credentials.

## Decision memory

During the [memory rollout](docs/agents/harness-memory.md#migration-preview),
user-confirmed preferences remain in the local store and are retrieved by category:

```sh
pnpm decision-memory get --category worktree-location --user local --project harness
pnpm decision-memory list --category worktree-location
pnpm decision-memory forget --id worktree-root --confirm
```

The store lives outside Git and is not encrypted or synced. Recording and
replacing preferences require a reviewed JSON file and explicit confirmation.
See [decision memory guidance](docs/agents/decision-memory.md) for scope,
precedence, and privacy rules.

Back up or restore ignored local project configuration explicitly after
key custody and age are ready:

```text
pnpm config:backup
pnpm config:backup -- --replace
pnpm config:restore
pnpm config:restore -- --replace
```

Backup validates the merged configuration before encrypting the complete local
file into the harness-scoped secure record `projects-config` in the custody
store, 1Password by default.

Harness knowledge lives in the registered harness vault. Discover it with
`pnpm wikis --json` and follow [vault access](docs/agents/harness-memory.md#knowledge-repository-access).
The retained [`docs/llm-wiki-harness/`](docs/llm-wiki-harness/) pages are historical
rollback copies. Vaults support topic directories, OKF templates, in-vault outputs,
and reviewed promotion into standalone knowledge repositories.
Harness-owned skills live in `harness-skills/`; portable shared skills belong in
[joshtsch/skills](https://github.com/joshtsch/skills).
Approved external skills sources, including [mattpocock/skills](https://github.com/mattpocock/skills)
and [pbakaus/impeccable](https://github.com/pbakaus/impeccable),
are recorded in `.codex/skill-sources.yml`. Use `pnpm dlx skills` for pushed
skills; use `pnpm link:skill` for local testing.

Impeccable is the default for UI shaping, critique, and polish. See
[UI design routing](docs/agents/agent-roles.md#ui-design-routing) and
[installation details](docs/agents/skills-and-plugins.md#impeccable-installation).

## Prompt/session optimization adapter

Normal harness work can submit a session trace through `adaptPromptSession`. Pass a session-scoped prompt, resolved context, operational events, artifacts, feedback, and observed state. The adapter validates trace provenance and sensitive content, derives open observations and ranked candidate improvements, returns an unsaved dry-run proposal, and returns a candidate handoff only when safety and outcome gates pass. Handoffs remain review-only; callers must not promote or apply them automatically.

```ts
import { adaptPromptSession, type PromptSessionInput } from "./src/optimization/index.js";

const input: PromptSessionInput = {
  harnessRoot: process.cwd(), sessionId: "session-1", traceId: "trace-1", projectKey: "harness",
  prompt: "Review the completed session",
  resolvedContext: { id: "context-1", provenance: "trace-1:context", summary: "resolved session context" },
  events: [{ sessionId: "session-1", projectKey: "harness", mode: "review", skill: "review", event: "complete", durationMs: 10, result: "success" }],
  artifacts: [{ id: "report", provenance: "trace-1:artifact:report", exists: true, valid: true }],
  observedState: [{ id: "working-tree", provenance: "trace-1:state:working-tree", matches: true }],
  feedback: [{ id: "feedback-1", source: "deterministic", summary: "diff check passed", proposedChange: "Suggest review mode for diff-only tasks", expectedBenefit: "fewer unrelated edits", risk: "false recommendation", confidence: 0.8, rollbackPath: "remove recommendation rule", verification: ["run tests"], scope: "harness", expectedBenefitScore: 0.8, cost: 0.1, riskScore: 0.1, evidenceStrength: 0.9 }],
};
const result = await adaptPromptSession(input); // Read-only; display result.proposal for review.
// Only after separate user approval of this exact proposal:
const applied = await adaptPromptSession(input, {
  confirmed: true, approvedProposalId: result.proposal.approvalId,
});
```

The adapter also returns review-only `ruleSuggestions` when a user states a
repeatable expectation, or when the caller supplies a bounded agent
`ruleSignals` entry. Each suggestion includes a proposed issue title and body,
but the harness does not create or publish a GitHub issue automatically. During
session setup, proposals are displayed without saving observations, suggestions,
or proposal contents in the session event log. The
[dry-run-first memory policy](docs/agents/harness-memory.md#dry-run-first-memory-changes)
requires separate approval before the adapter can persist the exact reviewed
batch to `observations.jsonl` and `rule-suggestions.jsonl` under
`docs/.scratch/setup/<session-id>/`. Changed proposals or relevant existing state
require fresh review; hooks without a display channel skip capture.
