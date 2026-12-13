---
name: consolidate
description: Roll a project's open sessions into one ranked handoff (open PRs to review, unfinished work, questions waiting on the user), then archive those sessions so work rolls forward from the handoff. Use when the user is falling behind across parallel sessions, asks what needs them, or asks to consolidate, roll up or start fresh; accepts an optional project.
---

# Consolidate sessions into one handoff

Turn many parallel sessions into one document the user can work from, then
clear the sidebar. The handoff replaces the sessions as the record of what is
open, so it must hold everything the archived sessions knew that still matters.
Consolidation reads and archives. It never merges, pushes, posts, closes PRs or
discards changes.

## Resolve scope

Accept `$consolidate [<project>]`. A project is a repository folder from
`pnpm projects --json`; the harness itself is one too. With no project, cover
every active session and group the handoff by project.

List active sessions with `list_sessions` (raise `limit` until none are cut
off). Assign each to a project by its `cwd`, worktree path or PR repository.
Leave out this session, scheduled-task runs, and sessions in other projects.

## Classify each session

Read each session's latest report with `list_events` (its wrap-up and final
message), its PR with `gh pr view`, and, when it has a worktree, `git status`
and `git log @{u}..` there. Put it in exactly one bucket, first match wins:

1. **Working**: `state` is `working`. Report it; never archive it.
2. **Waiting on the user**: an approval, question card or plain-text question
   is unanswered. Quote the question, with the session link.
3. **Ready for review**: an open PR whose [paired review](../paired-review/SKILL.md)
   reports nothing unresolved.
4. **In review**: an open PR with unresolved findings, or with no paired
   review yet. Summarize the findings; do not run the review here.
5. **Unfinished, no PR**: commits, uncommitted changes or a stated next step
   but no open PR. Record branch, worktree path and what is left.
6. **Done**: PR merged or closed, or a finished answer with nothing pending.
   A PR that Claude only linked later (`prLinkedByClaude`) does not make a
   session done.

When the evidence conflicts or is missing, put the session in the earlier
bucket and say why.

## Build the review queue

For buckets 3 and 4, order PRs so the user reviews each once:

- Stacked PRs (one's base is another's head) go together, bottom first.
- Then by what each unblocks (tracker dependencies, epic order), then age.
- For each PR: link, one line on what it changes, paired-review status,
  CI result, open review threads, and what the user must decide.

## Write the handoff

Write `docs/.scratch/consolidate/<project>-<YYYY-MM-DD>.md`:

1. **Focus first**: at most five items across all buckets, ranked by what
   unblocks the most work, each with the single action it needs.
2. **Questions waiting on you**: bucket 2, verbatim question, session link.
3. **Review queue**: as built above.
4. **Unfinished work**: bucket 5, enough to resume without the session:
   branch (full ref), worktree path, uncommitted files, next step.
5. **Done**: one line each, for the record.
6. **Kept open**: sessions that will not be archived, and why.

Link every PR and session. Keep it in the user's terms, not transcript
excerpts. No secrets or raw MCP output; follow
[data safety](../../docs/agents/data-safety.md).

## Archive and roll forward

Archive only after the handoff is written and the user approves the list.
Show the sessions to archive and those kept, then ask once.

Archive with the same checks as the
[orchestrator's cleanup](../orchestrator/SKILL.md#5-merge) (step 6: side
sessions, uncommitted or unpushed worktree work), applied to every in-scope
session rather than only an orchestrator's children. Also keep any session
that is working, has an unanswered approval or question card, is pinned
(unless the user names it), or is an orchestrator with running children.
Consolidation removes no worktrees or branches: unfinished ones are in the
handoff, and merged ones are the orchestrator's cleanup.

Archiving is reversible with `unarchive_session`; say so. Report what was
archived, what was kept, and the handoff path.

## Roll forward

Store the handoff durably with `$save`: the handoff file
as `--handoff`, questions waiting on the user as open questions in
`--decisions`. Keep the scratch file as the readable copy. The user then starts
one session from it (an orchestrator for multi-PR work) instead of reopening
the old ones; for new work after the queue is clear, that session runs
[backlog-select](../backlog-select/SKILL.md).
