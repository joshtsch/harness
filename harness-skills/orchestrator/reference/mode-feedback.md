# Feedback mode: run a project from the user's feedback

In feedback mode the user names a project, uses its running app, and sends
feedback in chat. You start the app, turn each piece of feedback into triaged
issues through a triage session, and start implementation and review for each
issue once it is filed and ready. The [main skill](../SKILL.md) still applies,
with these changes:

- The user's request for feedback mode authorizes, for this run: filing the
  triage session's issues (tasks under an existing epic, or a new epic when
  none fits), starting implementation and review sessions for those issues,
  relaying, and the cleanup of section 5 step 6 after a merge the user
  approved, done without offering it first. Report each filing and start in
  one line.
- It never covers a merge, a hosted migration outside a merge, or a tracker
  write other than filing the triage session's issues, such as relabeling or
  closing existing ones. Ask in chat for those.
- Feedback that is a question about how the app works, not a change request,
  goes to the triage session to answer; relay its answer.

The run lasts until the user ends it. When they do, send section 5 step 7's
report, naming the triage session among the sessions you manage, then stop the
app if you started it and offer to archive the triage session.

## 1. Start the project

1. Resolve the project with `pnpm projects --json`. Without a `start` block,
   tell the user to add one ([starting a project's app](../../../docs/agents/project-configuration.md#starting-a-projects-app))
   and stop.
2. Pick the mode the user names, else the default. `pnpm start` fast-forwards
   a clean main clone before starting, which section 5 step 2 forbids for a
   clone run against a hosted database. For a hosted mode, first update the
   clone with the project's documented hosted update command, dry run first.
   If it lists any migration, show the user the list and run it for real only
   on their yes, since no merge yes covers it. If the project documents no
   such command, ask the user before starting.
3. Run `pnpm start <project> [--<mode>]` with `run_in_terminal` from the harness
   root, so the user sees it in the Terminal panel. Link the tab and say where
   the app is served once its output shows it.
4. Rename this session `Orchestrator: <project> feedback`.

## 2. Pre-start the triage session

On this first turn, start one triage session (`initiation: "user_asked"`,
`context: "fresh"`, `cwd` = the harness root, `use_worktree: false`), since
later turns may be begun by a child's message, where the app refuses starts.
It reads the main clone and the tracker and writes no code:

```text
You are the triage session for <project>'s feedback run. The user tests the app running from <main clone>, started with `pnpm start <project>`.
I will send you the user's feedback, quoted. For each message:
- Answer questions about how the app behaves from the code and docs.
- Turn each change request into tasks shaped per docs/agents/triage-labels.md#shaping-tracker-work: fit each under an existing open epic, or draft a new epic when none fits. Give each task a type label, a readiness label, and Gherkin acceptance criteria. Mark it ready-for-agent only when the feedback settles its scope; otherwise ready-for-human with the open question and options.
- Check open issues for duplicates; name an existing issue instead of a new draft.
Report drafts to me with the full title, body, labels and parent epic. Do not file anything; I file them. Do not edit code.
```

## 3. Handle each piece of feedback

1. Send the user's words to the triage session, quoted.
2. When its drafts arrive, file them as written with `gh issue create`, link
   each task to its epic as a sub-issue, and tell the user each number in one
   line. If a draft names an existing issue, say so instead.
3. For each filed `ready-for-agent` task, start its implementation session
   through section 1 and its reviewer at the same time, parked, as in
   [mode-auto section 2](mode-auto.md#2-pre-start-every-session): the
   reviewer's brief opens with that section's wait line, both briefs use its
   implementer and reviewer lines, and you send the implementer the
   reviewer's id. The reviewer starts on the implementer's ready-for-review
   message, so no start waits on a child's turn. Feedback mode never stacks:
   hold a task that shares files or contracts with an issue in flight until
   that issue merges, and say so.
4. Bring each `ready-for-human` question to the user with the triage
   session's options. Their answer authorizes relabeling that issue to
   `ready-for-agent` and updating its body to match: have the triage session
   draft the new body and labels, write them yourself, then start it as in
   step 3.

Drafts usually arrive on a turn the triage session's message began, where the
app refuses `start_session`. When a start is refused, propose the
implementation and review sessions as `own_initiative` cards with the same
briefs, and tell the user in one line that the issue waits on those cards.

Keep at most three implementation sessions working at once. A slot frees when
its PR is open with a clean paired review; then start the next queued task as
in step 3. Queue the rest in filing order and name the queue in each report.
This queue replaces section 6 and section 5 step 7's backlog-select candidate
for the run.

## 4. After a merge

Bring the merge to the running app. For a hosted mode, section 5 step 2
already updated the main clone. For any other mode, fast-forward it with
`git -C <main clone> pull --ff-only`, plus any local migration step the
project documents; the merge yes covers the merged PR's migrations against
the local database only. If the project's start command does not reload code, offer
to restart its Terminal tab. Then tell the user what to look at in the app and
start any queued issue that was held for this merge.
