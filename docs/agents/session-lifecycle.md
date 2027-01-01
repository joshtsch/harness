# Session and Worktree Lifecycle

For repository creation or adoption, complete [Repository intake](repository-intake.md) first.

0. Run the repository-scope gate: inventory every repository the session may modify, classify each boundary, and register every durable project before opening issues or creating branches/worktrees.
1. Validate `projects.yml` and its permitted local overlay, then resolve the selected projects.
2. Require an explicit `--goal` and resolve the coordinating issue. Setup and `pnpm worktree` reject an issue that is not ready to implement and say why; shape issues per [Shaping tracker work](triage-labels.md#shaping-tracker-work). If one lacks Gherkin acceptance criteria, offer the user a scenario before starting.
3. Clone missing projects. At session start, inspect each participating default clone, fetch clean default checkouts with pruning, and fast-forward only when the local branch is an ancestor of its fetched origin branch. Preserve dirty, ahead, divergent, detached, and nondefault checkouts.
4. Report every prepared clone as `updated`, `current`, or `skipped` with a reason; record those outcomes in the manifest and events. If any clone is skipped, stop before bootstrap or worktree creation. Otherwise run project bootstrap setup when needed and verify the default branch is clean and exactly matches its remote-tracking branch.
5. Create one deterministic worktree per `{project, issue, branch}` tuple under the [external worktree root](project-configuration.md#worktree-root), after [claiming the issue](triage-labels.md#issue-claims) for the branch. Use an explicit attempt suffix for parallel retries.
6. Copy the project's declared [worktree env files](project-configuration.md#worktree-env-files), then run worktree setup and harness-owned verification. Required multi-project sessions fail closed if a selected project cannot be prepared; partial operation requires an explicit opt-in.
7. Work across the participating worktrees. Record transient session, project, issue, worktree, handoff, and recovery state in ignored `docs/.scratch/`.

`src/session/session-preparation.ts` owns phase order, and
`src/session/project-setup.ts` the verification shared with standalone worktree
creation; their tests define the behaviour.

At finalization the harness emits one `SessionFinalization` value with traceable
references only, never raw prompts, transcripts or credentials. Set
`HARNESS_OPTIMIZATION_ENABLED=0` to disable proposal generation. Enabled hooks
follow [dry-run-first review](harness-memory.md#dry-run-first-memory-changes).

## Initialization and project clones

Run `pnpm init:harness [--provider codex|gemini|claude] [--clone-projects]` from
the harness root. Without `--clone-projects` it only reports each project as
`existing`, `missing`, or `failed`. It never deletes or refreshes an existing
clone; inspect and repair a failed or partial destination before retrying.

## Session goal and agent context

Run `pnpm setup:session --goal "Expected outcome" <projects> <issue-number>`.
The goal is one line of at most 1000 characters. It is scanned for likely secrets
and PII, which cannot prove it safe, so review it yourself.

The manifest and generated session instructions live under
`docs/.scratch/setup/<session-id>/`. The manifest's `agentInstructions` field
points to the adjacent `AGENTS.md`, and successful setup prints its path.
Load that file alongside harness and project instructions before agent work.
It records intent and does not replace project-owned instructions or grant
authority. Setup never rewrites a project's tracked `AGENTS.md`.

Session start refreshes safe default clones, an exception that permits
synchronization, never implementation, in the default clone.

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

Pass an ordered JSON todo list to `pnpm save` with `--todos <file>`, and update it
with `pnpm continuation:todos`. Keep stable IDs while editing. Resolve a revision
conflict by resuming the latest checkpoint and applying the changes again.

## Inspecting self-optimization evidence

After [dry-run review and separate approval](harness-memory.md#dry-run-first-memory-changes),
evidence may be stored in `docs/.scratch/setup/<session-id>/observations.jsonl`.
A candidate is not an accepted or promoted change; nothing applies it
automatically. `tests/end-to-end-self-optimization.test.ts` shows the path from finalization to review-only handoff.

## Publishing and cleanup

1. Explicitly validate, push, and create or update a change request with the [`create-change-request` skill](../../harness-skills/create-change-request/SKILL.md). For harness changes, run the required review loop before creating the change request. Use available MCP tools first, the configured provider CLI second, and report an actionable manual fallback when neither is available.
2. After the change request is merged, explicitly verify the merged state before removing the worktree or local branch. Never implicitly push, merge, close issues, or delete worktrees.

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
`--parallel "<reason>"`; `pnpm setup:session` accepts the last two. Without them a
new branch starts from the tip of the project's open change requests, or from the
default branch when none is open. The errors say which option to pass.

- Convert a change request to a draft to park it; drafts, forks, bot change
  requests and parallel branches are never a tip.
- A branch with no change request yet is not seen; name it with `--base` to stack
  on it.
- When a stack's bottom branch merges and is deleted, rerun with
  `--refresh --base` and the branch it merged into to replace the record.
- `--refresh` fetches with pruning before validation; without it, validation uses
  cached remote-tracking refs.
- After a failed creation, preserve the branch and worktree and retry once the
  error is fixed. Nothing is cleaned up or reset automatically.
