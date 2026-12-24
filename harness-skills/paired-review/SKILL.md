---
name: paired-review
description: Run the paired review loop between an implementation session and a separate review session. Use once a feature branch is committed and before opening its pull request (change request), after pushing to an open PR, when asked to review a branch or PR as the paired review session, or when review findings arrive from another session.
---

# Run the paired review loop

This skill executes [the paired review loop](../../docs/agents/session-completion.md#5a-run-the-paired-review-loop),
which defines the rules. An implementation session and a review session are
defined in [Agent Context](../../GLOSSARY.md#agent-context). Its review session
runs the pre-PR readiness review gate; it does not replace the routing review gates
in [contributing](../../docs/agents/contributing.md).

## As the implementation session

1. Once the change runs locally and is committed on the feature branch, and
   before opening the change request, offer the user a paired review session
   against the local branch. Do not wait for them to ask.
   In Claude Code, propose it with `start_session` (`initiation: "own_initiative"`,
   `context: "fresh"`) using the review prompt below; it starts only when the user
   accepts. Other providers: ask in chat and start it only on the user's yes.
   If you already have a review session's id, such as one an orchestrator
   started with you, skip the offer and send that session the ready-for-review
   message with `SendMessage`.
2. If the user declines, run the readiness review yourself; the routing review gates still apply. Open the
   change request and note the declined review in it and in the completion report.
3. When findings arrive, fix or explicitly accept each one. After each fix commit,
   send the same review session a re-review request that lists accepted findings
   with their reasons. In Claude Code, use `SendMessage` with its `local_…` session
   id, never a new session.
4. When the review session reports no unresolved findings, open the change request
   with [`create-change-request`](../create-change-request/SKILL.md) and record the
   review outcome in it: clean, or the accepted findings with their reasons.
5. After any later push to the open change request, send the same review session a
   re-review request with the change request link and repeat steps 3–4.

## As the review session

1. Run the readiness review per
   [Review routing](../../docs/agents/agent-roles.md#review-routing) on the branch
   or change request: the built-in `/code-review` in Claude Code, then a check
   against the originating issue's acceptance criteria. Read the linked code, not
   only the diff. For an unpushed branch, run it in the worktree path. Do not edit
   the implementation branch.
   When the change adds or changes a UI element, also run the Impeccable
   critique per [UI critique](../../docs/agents/session-completion.md#ui-critique)
   and report its design findings with the code findings. In a project with
   Storybook, also review the added or changed stories and their play
   functions in a running Storybook per
   [UI stories](../../docs/agents/session-completion.md#ui-stories), and report
   what you looked at.
2. Send findings to the originating implementation session without asking the
   user; in Claude Code, use `SendMessage` to the session that started you. Write
   each finding in the `caveman-review` format, its companion route. Treat
   findings the implementation session accepted with reasons as resolved.
3. On each re-review request, review the new head and send only unresolved
   findings, or state that none remain.
4. Before sending the findings that end a review round, stop any process you
   started to verify the change, per
   [Stop what testing started](../../docs/agents/session-completion.md#3a-stop-what-testing-started).

## Review prompt

Fill every field; the review session starts cold.

```text
Run $paired-review as the review session.
Branch: <branch name> at <worktree path> (review with `git diff <recorded base, such as origin/main or the branch below in the stack>...HEAD` after `git fetch origin`)
Change request: <link, or "not opened yet">
Originating issue: <link>
Review with: the readiness review route (docs/agents/agent-roles.md#review-routing); findings in caveman-review format.
UI change: <"yes — run the Impeccable critique, review changed stories in Storybook if the project has it, and report both", or "no">
Send findings to: <"the session that started you", a local_… session id, or "relay to the user">
```

When the provider cannot start or message sessions, give the user this prompt
with "relay to the user" and relay findings manually.
