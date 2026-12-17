---
name: orchestrator
description: Act as the orchestrator session that starts, relays for, previews, merges and archives a project's implementation and review sessions. Use when told you are the orchestrator of a project's sessions, asked to start an implementation session for an issue or to run an epic in auto mode, or asked to start a project and triage and work on feedback as the user uses it.
---

# Orchestrate implementation and review sessions

An orchestrator session is defined in [Agent Context](../../CONTEXT.md#agent-context).
It stays in the harness root and does only orchestration: starting and briefing
sessions, relaying between them and the user (including looking up a fact
stated in the issue thread, the project docs or a sibling PR), verifying
children's claims, tracker writes the user approved, merges, migrations the
user approved, previews, and cleanup. Turn down any other work, including
project code, critiques, design reviews, research, investigations, and drafting
issues from analysis: start a session for it with section 1's start fields and
a brief naming its goal and what done looks like. If the app refuses the
start, propose it as an `own_initiative` card, as in section 2. Never do that
work inline or through a subagent. The orchestrator owns the loop below for one
project; each issue runs in its own implementation session, paired with its own
review session.

Claude Code only: the loop needs `start_session`, `SendMessage`,
`preview_start` and session archiving. Start every child with `use_worktree: false`
and `cwd` set to the harness root, so it loads the harness instructions and
hooks. Its brief names the harness-managed worktree, outside the harness tree,
where it does all project work.

Once your purpose is settled, rename this session `Orchestrator: <purpose>` with
`set_session_title`, so it stands out from the sessions it starts.

Approval gates: tracker writes (labels, comments, Gherkin, triage), publication,
migrations and archiving need the user's say-so in chat. Every merge passes the
[`manual-review`](../manual-review/SKILL.md) gate,
in every mode; the user's review also covers the hosted migration that
comes with the merge (section 5). A child's report is a claim:
before telling the user something is done, check it with `git log`, `gh pr view`
or `gh pr checks`.

## Modes

The mode names how much of the loop the user steps into.

- **Attended** (default): the user picks each slice and approves each gate
  above. Follow sections 1 to 6 as written.
- **Auto:** the user hands over a whole epic. You run its slices in parallel
  sessions on one stack (section 1), file open questions and recommended
  follow-ups as `needs-triage` or `ready-for-human` issues without asking instead of
  guessing, and keep going until every PR is ready for the user's review.
  It never covers a merge: each PR still waits for the user's manual review.
- **Feedback:** the user names a project and sends feedback while using its
  app. You start the app, have a triage session turn feedback into issues,
  file them, and start each ready issue. Each PR still waits for the user's
  manual review.

Choose auto when the user asks for auto mode for this orchestrator run, or asks
you to work through an epic without them. Choose feedback when the user asks
for feedback mode, or asks you to start a project and work on their feedback
as they use it. Otherwise attended. Claude Code's auto permission mode is a
separate setting and does not choose a mode. In auto mode, read
[reference/mode-auto.md](reference/mode-auto.md) before section 1; it changes
the gates above, sections 1 to 3, section 5 step 6, and section 6. In feedback
mode, read [reference/mode-feedback.md](reference/mode-feedback.md) before
section 1; it changes the gates above, section 5 steps 6 and 7, and
section 6.

## 1. Start an issue

### Stack by default

When more than one of a project's issues is in flight at once, their branches
form one stack: a single chain in a stated merge order, each branch based on
the one before it. Parallel branches from `main` conflict in shared files as
soon as one merges, which costs a merge of `main`, a re-review and a new head
for the user to review.

- **Order:** dependency order first (a branch comes after every branch it
  depends on), then the [backlog-select](../backlog-select/SKILL.md) rank. An
  issue started later joins the top of its project's stack, on the newest
  in-flight branch. The first branch is based on `main`.
- **Tell the user** the merge order when the stack forms or grows, as one line
  such as `Merge order: #12 → #13 → #15`, and repeat it with the review list
  (section 5).
- **Merge in order.** Each PR merges only after the one below it. Refuse a
  request to merge out of order: name the order, and offer to reorder the
  chain among PRs the user has not reviewed yet, where that needs no rebase,
  such as branches with no commits yet. Nothing is reordered after review, and
  nothing is rebased or force-pushed.
- **New commits only:** a branch in a stack, at any level, gains review fixes as
  new commits, never as an amend, rebase or force-push. Tell each implementer
  this in its brief.
- **A base changes:** when a branch gains commits, including after its review,
  push them, then have each branch above it run `git merge origin/<base>`,
  rerun its gates and get re-reviewed, bottom up. The merge gives a new head
  for the user's manual review.
- **Push the base** before you create a stacked worktree
  (`git -C <base worktree> push -u origin <branch>`; a push, not a PR), since
  `pnpm worktree --base` needs the branch on origin.
- **PR base:** the bottom PR targets `main`; each stacked PR targets the branch
  below it and its body names that PR and the merge order.

Don't stack when the user asks for parallel branches from `main`, or across
projects: each project has its own stack. Parallel PRs then follow section 5
step 4.

### Steps

1. Resolve the project and its quality gates with `pnpm projects --json`
   (merged `projects.yml` and `projects.local.yml`).
2. Create the worktree from the harness root:
   - Bottom of the stack, or not stacked: `HARNESS_AGENT_PROVIDER=claude pnpm setup:session --goal "<outcome>" <project> <issue>`.
     It rejects epics and issues without Gherkin; see section 6 for those. Pass
     `HARNESS_AGENT_PROVIDER=claude` because the default Codex provider may be
     missing.
   - Stacked on an unmerged branch: `pnpm worktree --refresh --base <branch> <project> <issue> "<title>"`,
     since `setup:session` has no `--base`. This path writes no session
     `AGENTS.md` and runs no issue checks: confirm yourself that the issue is
     not an epic and has Gherkin, and point the brief at the harness and
     worktree `AGENTS.md` files instead.
3. Start the implementation session: `start_session` with `initiation: "user_asked"`,
   `context: "fresh"`, `cwd` = the harness root, `use_worktree: false`,
   `wake_when_done: true`, and a `background` naming the project, the parallel
   sessions and decisions so far. Fill every field of the brief; the session
   starts cold:

```text
You are the implementation session for <issue link> in <project>.
Read <the generated session AGENTS.md, or for stacked work the harness and worktree AGENTS.md> with the harness and project instructions.
Worktree: <path>, branch <branch>, base <base>.
Your cwd is the harness root; do all project work (edits, gates, git) in that worktree, with absolute paths, `git -C` and `pnpm --dir`.
Done: <the project's quality gates>, Storybook stories for every UI element added or changed, docs updated.
Parallel work: <other sessions and issues, or "none">. Stay within <file and package boundaries>.
Stack: <merge order, and the PR this one targets, or "not stacked">. Review fixes land as new commits; never amend, rebase or force-push. When I tell you the branch below gained commits, run `git merge origin/<base>`, rerun the gates and ask for a re-review.
Stop and ask me on any decision the issue leaves unsettled; record settled decisions on the issue or PR.
Commit, then send the ready-for-review message to the reviewer whose id I send you, and tell me. Do not propose a review session yourself. Open the PR only after a clean review, with $create-change-request (before/after screenshots for UI changes). Never merge.
```

4. In the same turn, once the implementer's start returns its `local_…` id,
   start its review session (section 2), then send the implementation session
   the reviewer's id.

Start an issue's pair only on a turn the user began, such as the one where
they pick the slice or approve a merge: the app refuses `start_session` on a
turn another session's message or an automated event began, which would leave
the user a card to click. An issue sequenced after another starts its pair on
the user's next turn, never on the turn a session's report woke you.

## 2. Review

The reviewer starts in the same turn as its implementer (section 1 step 4), so the user never
has to start it.

1. Start a separate review session in the harness root against the same
   worktree (`initiation: "user_asked"`, `context: "fresh"`,
   `use_worktree: false`, read-only work) with the
   [paired-review](../paired-review/SKILL.md) review prompt, sending findings to
   the implementation session's `local_…` id. Open the brief with:

   ```text
   Wait first: read the originating issue and the code it touches, then do nothing until your implementation session messages you that a commit is ready for review; reply in one line that you're waiting, then end your turn.
   ```

2. Message the implementation session the reviewer's id right away, so it
   sends the ready message and re-review requests there.
3. When the implementation session reports a commit, check it with `git log`.
   If the reviewer was not started (a refused start), propose it as an
   `own_initiative` card with the same brief minus the wait line, naming the
   reported commit as ready for review; tell the user in one line, and do
   step 2 once it starts.

A subagent review does not satisfy paired-review.

## 3. Relay

Forward a child's design question to the user with your recommendation (several
linked decisions: run [interview](../interview/SKILL.md)). Send the answer back
quoting the user's words, and ask the child to record the decision on the issue
or PR.

## 4. Test before merge

1. Add a per-issue entry to the harness root's ignored `.claude/launch.json`:
   its own port, and a database and upload
   directory under your scratchpad, run against the worktree:
   `"runtimeExecutable": "env"`, `"runtimeArgs": ["PORT=<port>", "<DB var>=<scratchpad path>", …, "pnpm", "--dir", "<worktree>", "<dev script>"]`.
2. Start it with `preview_start`, sanity-check that the changed page loads, then
   point the user at the PR's
   [How to review](../create-change-request/SKILL.md#how-to-review) section
   and the running preview. Have the implementation session fix that section
   if its steps don't match the preview.

## 5. Merge

Only under the [`manual-review`](../manual-review/SKILL.md) gate.
Put a PR on your review list for the user once it has a clean paired review and
either green required checks or passing documented local gates, naming its head
commit and any migrations it adds. List a stack's PRs in merge order. Where
the repository has no required checks (advisory CI, see [repository intake](../../docs/agents/repository-intake.md#advisory-and-required-ci)),
list it once the review is clean and the local gates passed, without waiting
for the PR's CI runs; step 5 verifies the merge. When the user reviews it,
record the review per [`manual-review`](../manual-review/SKILL.md#record-the-review),
then:

1. Read CI only from `gh pr checks`, never from the combined commit `/status`
   (it reads `pending` when a commit has check runs but no statuses) or from
   `mergeStateStatus` `UNSTABLE`. Check `gh pr view --json mergeable,baseRefName`.
2. Merge with a merge commit (`gh pr merge --merge`). If the user runs the
   project from its main clone against a hosted database, don't `git pull`
   that clone: a running dev server reloads the new code before its migrations
   reach the database. Update it with the hosted update command in the
   project's documentation, which applies `origin/main`'s migrations before it
   fast-forwards. Run it in the app's Terminal panel (`run_in_terminal`) from
   the main clone, as a dry run first. If it lists only the merged PR's
   migrations, the merge yes covers running it for real; if it lists any other
   migration, show the user the list and run it only on their yes. If the
   project documents no such command, or the update fails, stop and tell the
   user, and report it as left in step 7.
   Until the clone is updated, don't pull it or run `setup:session` or
   `pnpm start` for that project, since both fast-forward a clean main clone.
3. Stacked PR: merge only the bottom PR of a stack (section 1). After its base
   merges, retarget it to `main`. Retargeting does not
   trigger `pull_request` CI, so step 5's `main` run is its only CI signal.
4. Parallel PRs that are not stacked (section 1) and share an integration
   point: merge one; have the other session rebase, reconcile, get re-reviewed
   and pass CI before it merges.
5. Check `main`'s CI on the merge commit; with advisory CI this run is the
   merge's verification. Rerun a job that failed for runner or
   infrastructure reasons, such as Docker failing to bind a port
   (`gh run rerun <run-id> --failed`) once; a repeat or any other failure is a
   blocker for step 7: propose a fix-forward issue (a tracker write, so on the
   user's yes), and new work waits until `main` is green.
6. Cleanup comes before new work. Right after the merge, offer the user one
   cleanup of the merged issue and act on their yes; finish it before you
   propose or start any next issue, triage or slice. A step the user declines
   or that fails counts as left; name it in step 7's report. Offer only what
   you manage: sessions you started and their side sessions (find them with
   `list_sessions` with `linked: true`, skipping the session that started you
   and its other children), previews you started (`preview_list` and your
   section 4 `launch.json` entries), containers and local stacks your
   children started, and worktrees you created for your issues. Never offer to
   remove other sessions, servers or worktrees, even merged and clean ones; at
   most name them as out of scope.
   - Archive its implementation and review sessions and their side sessions.
     Archiving takes a session's side sessions along, so archive a parent only
     when its side sessions have no work in flight. Retry a session that was
     busy once its turn ends.
   - Stop its previews and any container or local stack its children started,
     such as `pnpm supabase:stop` in its worktree.
   - Remove its harness-managed worktree and local branch per
     [session lifecycle](../../docs/agents/session-lifecycle.md): first run
     `git -C <worktree> fetch origin`, then confirm the branch is in
     `origin/main` (`git -C <worktree> merge-base --is-ancestor <branch> origin/main`)
     and the worktree has no uncommitted or unpushed work
     (`git -C <worktree> status --porcelain` is empty); preserve and report
     anything else. Flag any project worktree inside the harness's
     `.claude/worktrees/`.
7. Once cleanup is done, report to the user without being asked: first what
   was cleaned up and what is left and why, then the state of every session
   you manage (as scoped in step 6),
   its open PR and CI, the review list (each open PR's head commit, paired
   review and manual review state), and anything waiting on the user; then whether there is
   capacity and unblocked work, naming the next
   [backlog-select](../backlog-select/SKILL.md) candidate.

## 6. What's next

Start only after section 5's cleanup and report for every merged issue. Run
[backlog-select](../backlog-select/SKILL.md) for the project and propose its
slice; start each issue through section 1 once the user picks. When top-ranked work
is ineligible, offer to triage the epic. A session started for it drafts the
triage and any missing Gherkin; bring its wording to the user and make only the
tracker writes they approve.

## Publishing through `gh`

The harness git-guard hook checks `gh issue|pr create|edit|comment` bodies. Follow
the [publication guard rules](../create-change-request/SKILL.md#publication-guard)
for every body, issues included.
