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
report, then stop the app if you started it.

## 1. Start the project

1. Resolve the project with `pnpm projects --json`. Without a `start` block,
   tell the user to add one ([starting a project's app](../../../docs/agents/project-configuration.md#starting-a-projects-app))
   and stop.
2. Run `pnpm start <project> [--<mode>]` with `run_in_terminal` from the harness
   root, so the user sees it in the Terminal panel. Use the mode the user
   names, else the default. Link the tab and say where the app is served once
   its output shows it.
3. Rename this session `Orchestrator: <project> feedback`.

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
   through section 1 and its reviewer through section 2, unless it shares
   files or contracts with an issue already in flight; base it on that issue's
   branch or hold it until that merges, and say which.
4. Bring each `ready-for-human` question to the user with the triage
   session's options. On their answer, have the triage session update the
   issue to `ready-for-agent`, then start it as in step 3.

Keep at most three implementation sessions working at once; queue the rest in
filing order and name the queue in each report.

## 4. After a merge

Section 5 updates the main clone the app runs from, which reloads the change
in the running app. Tell the user what to look at in the app, then start the
next queued issue. If the project's start command does not reload code, say
so and offer to restart its Terminal tab.
