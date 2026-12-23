# Session and Worktree Lifecycle

For repository creation or adoption, complete [Repository intake](repository-intake.md) first.

0. Run the repository-scope gate: inventory every repository the session may modify, classify each boundary, and register every durable project before opening issues or creating branches/worktrees.
1. Validate `projects.yml` and its permitted local overlay, then resolve the selected projects.
2. Require an explicit `--goal` and resolve the coordinating issue and purpose. Every implementation session must resolve an existing issue through the configured tracker; tracker access failures fail closed. Session setup and `pnpm worktree` reject issues marked `epic` or `ready-for-planning`; use a deliverable sub-issue for implementation. They also reject issues without Gherkin acceptance criteria, whatever their labels; the error tells the agent to offer the user a scenario before starting. They also reject issues that break the [tracker shaping rules](triage-labels.md#shaping-tracker-work), such as a `needs-triage` issue, a ready issue with no type label, a new task with no parent epic, or a task with open subtasks; shape new issues per that section. Store the goal in the session manifest and adjacent generated `AGENTS.md`.
3. Clone missing projects. At session start, inspect each participating default clone, fetch clean default checkouts with pruning, and fast-forward only when the local branch is an ancestor of its fetched origin branch. Preserve dirty, ahead, divergent, detached, and nondefault checkouts.
4. Report every prepared clone as `updated`, `current`, or `skipped` with a reason; record those outcomes in the manifest and events. If any clone is skipped, stop before bootstrap or worktree creation. Otherwise run project bootstrap setup when needed and verify the default branch is clean and exactly matches its remote-tracking branch.
5. Create one deterministic worktree per `{project, issue, branch}` tuple under the [external worktree root](project-configuration.md#worktree-root). Create an issue-derived branch or attach the selected existing branch. Include the issue key and normalized ticket title in bounded, filesystem-safe names. Use an explicit attempt suffix for parallel retries.
   Before creating the worktree, setup and `pnpm worktree` [claim the issue](triage-labels.md#issue-claims) for the branch: they add `in-progress` and an expiring claim comment, or renew this checkout's own claim, and stop when another session or the owner holds it.
6. Copy the project's declared [worktree env files](project-configuration.md#worktree-env-files), then run worktree setup and harness-owned verification. Required multi-project sessions fail closed if a selected project cannot be prepared; partial operation requires an explicit opt-in.
7. Work across the participating worktrees. Record transient session, project, issue, worktree, handoff, and recovery state in ignored `docs/.scratch/`.

The preparation flow in `src/session/session-preparation.ts` owns phase order
across selected Projects and per-Project state. The shared `ProjectSetupOptions`
context in `src/session/project-setup.ts` carries setup metadata into setup and
verification. Its `verifyPreparedProject` owns the clean check, required lint and
format checks, and second clean check used by both session startup and standalone
worktree creation. Session preparation supplies the following verification and
workflow commands; standalone creation runs only the shared quality checks.

The `scripts/setup-session.ts` entry point resolves inputs and supplies runtime
adapters. Test phase order, failures, and manifest updates
in `src/session/__tests__/session-preparation.test.ts`. The
`project-preparation.test.ts` tests shared verification behavior through its
interface. The `session-start-integration.test.ts` and
`worktree-integration.test.ts` tests cover the command wiring.

Standalone worktree creation reuses its bootstrap context for worktree setup and
verification, with the worktree path and branch-based session ID. Its bootstrap
session ID remains issue/title-based. Session startup keeps one session ID and
setup events throughout; standalone setup retains its direct setup calls.

At finalization, the harness emits one `SessionFinalization` value after worktrees,
artifacts, and observed state are complete. It contains only traceable references,
structured events, feedback, and validation results; it never contains raw prompts,
transcripts, credentials, or project implementation details. Successful sessions can
produce a review-only handoff, while failed, cancelled, and interrupted sessions can
still provide evidence without producing side effects. Hook failures are diagnostics,
not session failures.

The setup lifecycle enables the hook by default. Set `HARNESS_OPTIMIZATION_ENABLED=0`
to disable proposal generation for a session; setup completion is unaffected.
Enabled hooks still follow [dry-run-first review](harness-memory.md#dry-run-first-memory-changes).

## Initialization and project clones

Run `pnpm init:harness [--provider codex|gemini|claude] [--clone-projects]` from the
harness root. Initialization checks prerequisites, then validates the merged
`projects.yml` and local overlay before inspecting or cloning any project.
Project inspection does not require environment variables for unrelated tool
mappings. Dependency restoration and provider-specific verification follow the
project stage.

Without `--clone-projects`, each configured project is reported as `existing`,
`missing`, or `failed`. Missing clones are allowed and the command prints the
restore invocation. Inspection performs no clone, fetch, setup script, branch
change, or worktree creation. An empty configuration reports `none configured`.

With `--clone-projects`, missing projects are cloned into ignored `projects/`
and reported as `cloned`. Existing repository roots, including dirty clones,
are preserved and reported as `existing`. Directories belonging to another
repository are rejected rather than mistaken for a project clone.

All configured projects receive a result even when a clone or inspection fails.
Failures report safe status without remote URLs or raw command output, then
initialization exits nonzero before restoring dependencies. Check repository
access and destination paths locally. Failed or partial destinations are
preserved; inspect and repair them before retrying. Successful clones are reused
on retry. Initialization never deletes destinations or refreshes existing
clones; selected session setup owns the subsequent lifecycle.

## Session goal and agent context

Run `pnpm setup:session --goal "Expected outcome" <projects> <issue-number>`.
The goal must be a non-empty single line of at most 1000 characters. The existing
sensitive-content scanner rejects likely secrets or PII; callers must still
review goal text because pattern checks cannot prove it safe.
The purpose comes from the resolved issue title; a goal is supplied separately.

Session setup resolves project configuration references from the process
environment first, then from the ignored harness-root `.env` file. Values are
passed only to project configuration parsing; `.env` is not loaded into
`process.env` or inherited by child setup commands. Keep `.env` local and never
include its contents in session notes or logs.

The manifest and generated session instructions live under
`docs/.scratch/setup/<session-id>/`. The manifest's `agentInstructions` field
points to the adjacent `AGENTS.md`, and successful setup prints its path.
Load that file alongside harness and project instructions before agent work.
It records intent and does not replace project-owned instructions or grant
authority. Setup never rewrites a project's tracked `AGENTS.md`.

Session start always refreshes safe default clones. The legacy `--refresh` flag
is accepted without an extra fetch. This exception permits synchronization,
never implementation in the default clone. Claude Code enforces this with the
[default-clone guard](skills-and-plugins.md#claude-code-settings). Standalone worktree creation retains
its explicit refresh behavior. Fetch and fast-forward failures are reported as
skipped; bootstrap does not run on skipped clones.

## Portable continuation

The portable continuation contract, including storage authority, encryption,
leases, retries, and project metadata, is defined in
[ADR-0015](../adr/0015-supabase-only-session-state.md). Follow the provider-neutral
`save` skill for routine saves and resumes.

Keep `projects.local.yml` as the machine-local overlay. Hydrate it after remote
changes without replacing machine-specific fields. The `pnpm save:audit` flow
stores a review-only evaluation; ordinary `pnpm save` does not run an audit or
promote tentative decisions. Never put credentials or raw transcripts in a
continuation artifact.

Session todos are an optional ordered JSON artifact passed to `pnpm save` with
`--todos <file>`. Update the list with
`pnpm continuation:todos -- --session-key <key> --todos <file>` or use
`--checkpoint-file <file>` for an active resumed claim. Keep stable IDs while
editing the list and use `open` and `completed` statuses. The first open todo is
surfaced as `nextTodo` after save and resume. Todo updates use the same
encrypted artifact revisions and remote revision check as other checkpoint
data; resolve a revision conflict by resuming the latest checkpoint and
applying the intended list changes again.

## Inspecting self-optimization evidence

The end-to-end path is:

`SessionFinalization` -> redacted adapter input -> evaluation gates -> unsaved memory proposal and review-only handoff -> explicit approval -> evidence persistence.

After [dry-run review and separate approval](harness-memory.md#dry-run-first-memory-changes),
evidence may be stored for the session under
`docs/.scratch/setup/<session-id>/observations.jsonl`. Each line contains a
trace-scoped observation; raw prompts, transcripts, credentials, PII, and
project implementation details are excluded. Inspect this file locally when
diagnosing a session, then use the returned handoff's validation guidance and
rollback path for human review. A candidate is not an accepted or promoted
change, and this workflow never applies it automatically.

If collection is unavailable or not wanted, run setup with
`HARNESS_OPTIMIZATION_ENABLED=0`. The setup command displays dry-run proposals
and diagnostics without saving them to session logs. Hooks without a display callback skip capture. A hook
failure does not change the primary session result. Failed safety, outcome,
artifact, or observed-state gates produce no handoff; their evidence remains
unsaved unless its dry run is separately approved.

```ts
const finalization = finalize({
  sessionId: "session-1", traceId: "trace-1", projectKey: "harness", status: "success",
  prompt: { id: "prompt-1", provenance: "trace-1:prompt" },
  resolvedContext: { id: "context-1", provenance: "trace-1:context", summary: "review mode" },
  events, artifacts, feedback, observedState,
});
```

A failed session keeps evidence but cannot imply a successful handoff:

```ts
const finalization = finalize({
  sessionId: "session-2", traceId: "trace-2", projectKey: "harness", status: "failed",
  prompt: { id: "prompt-2", provenance: "trace-2:prompt" },
  resolvedContext: { id: "context-2", provenance: "trace-2:context", summary: "implementation mode" },
  events, artifacts, feedback, observedState,
});
```

Setup validates optional session tool metadata and records only its tool names in the session manifest. See [project configuration](project-configuration.md) for its location, resolution, mapping contents, and data-safety rules.
8. Explicitly validate, push, and create or update a change request with the [`create-change-request` skill](../../harness-skills/create-change-request/SKILL.md). For harness changes, run the required review loop before creating the change request. Use available MCP tools first, the configured provider CLI second, and report an actionable manual fallback when neither is available.
9. After the change request is merged, explicitly verify the merged state before removing the worktree or local branch. Never implicitly push, merge, close issues, or delete worktrees.

While work continues past a claim's expiry, for example on resume, renew it with `pnpm claim renew <owner>/<repo> <number>`. Release it with `pnpm claim release <owner>/<repo> <number>` after the change request merges or when the work is abandoned.

Interrupted operations must preserve partial state and resume where safe. If scratch metadata is lost, reconstruct what can be inferred from Git and worktree state and report unknown tracker relationships rather than deleting anything.

## Existing worktrees

Changing the root does not move or remove existing worktrees. Legacy `.worktrees/`
remains ignored. Inventory every project's registered checkouts with
`git -C projects/<project> worktree list --porcelain`; Git registrations preserve
discovery across root changes. New creation uses only the configured external
root. If the same branch is still checked out at an old location, Git refuses a
duplicate; resolve the location before retrying.

When explicitly authorized to relocate a worktree, stop its active sessions,
record its branch and status, and create the destination parent outside the
harness. Run `git -C projects/<project> worktree move <old-path> <new-path>`.
Verify registration, branch, and status at the new path. Preserve dirty and
untracked files; do not replace a failed move with removal/recreation. Git may
refuse locked or submodule worktrees; resolve that condition separately.

Update local session references to the moved path before resuming. To roll back,
stop affected sessions and use the same Git move command with reversed paths;
restore those session references. Unmoved legacy worktrees remain available for
existing sessions, but all newly created worktrees must use the external root.

## Harness changes

For harness changes, follow the branch, verification, review, and merge-request workflow in [contributing.md](contributing.md).

## When to start from the default branch

The user reviews one stack from the bottom up, so stack new work unless one of
these holds:

- **A fix is needed first.** It must merge before the work now awaiting
  review: the live product or the default branch is broken, data or security is
  at risk, or the waiting work cannot merge without it. Ask: would the user
  want to merge this ahead of everything in the stack?
- **The user asks for it.**

These are not reasons: the work touches other files, is small or docs only, the
stack is long, or stacking takes an extra merge. When unsure, stack.

Put a fix for something an unmerged branch introduced on that branch, not on
the default branch, which does not have the problem.

To start from the default branch, pass `--parallel "<reason>"` with one line on
why it cannot wait, and tell the user the reason. It is recorded in
`branch.<branch>.harness-parallel`. Keep the change to the fix alone, and offer it for
review ahead of the stack. After it merges, merge the default branch into the
bottom of the stack, then each branch into the one above it.

The [stack guard](skills-and-plugins.md#claude-code-settings) blocks a change
request into the default branch that skips an open stack. Merge the stack tip
into the branch, rerun its gates and target the tip, or record the reason if it
is a fix that is needed first.

## Worktree branches and bases

`pnpm worktree` accepts `--branch <branch>`, and either `--base <origin-branch>` or
`--parallel "<reason>"`; `pnpm setup:session` accepts the last two.
The worktree path still comes from issue identity and title. A selected existing
remote branch gets an origin upstream. A newly created branch does not track its
base; after publication, reuse can attach its own origin upstream. A local
branch is attached without
resetting its commits. A local branch with a different upstream is refused when
the same branch also exists on origin. Default branches are never attached as
session worktrees.

A new branch stacks on work that awaits review. Without `--base`, `pnpm
worktree` and `pnpm setup:session` start it from the tip of the project's open
change requests on GitHub, or from the default branch when none is open. With more than
one tip they stop and list them; choose one with `--base`. Drafts, forks, bot
change requests and branches recorded as parallel are never a tip, so convert a
change request to a draft to park it. A branch with no change request yet is
not seen either; name it with `--base` to stack on it. An existing branch with no
recorded base takes the default branch. `--base` with the default branch is
refused while a stack is open; use `--parallel`. A change request into another
long-lived branch, such as a release, is not part of the stack. The harness
stores the base as `origin/<branch>` in `branch.<branch>.harness-base` in the
project’s shared Git configuration. Reuse reads it and rejects conflicting
`--base` values. Legacy worktrees without a recorded base adopt the selected
base only after their path, repository, and checked-out branch are verified.

When a stack's bottom branch merges and is deleted, the branch above it still
records it. Rerun with `--refresh --base` and the branch it merged into to replace the
record; an explicit base replaces only a record that is gone from origin.

`--refresh` runs `git fetch --prune origin` before branch/base validation. Without
it, validation uses cached remote-tracking refs, except that a newly chosen base
other than the default branch is always fetched, and a failed fetch stops creation. `readWorktreeBase` reads the
recorded value and verifies that its origin ref still exists; callers needing
fresh evidence must fetch with pruning first. A missing recorded base is an
error, never permission to fall back to the default branch. Creation and reuse
reject a base equal to the worktree branch.

If creation fails after a tracking branch or worktree was created, preserve it
and retry after addressing the error. No cleanup or branch reset is automatic.
