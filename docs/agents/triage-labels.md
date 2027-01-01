# Triage labels

Use canonical labels for issue type and workflow state. A new issue enters
through `needs-triage` unless [the user approved it](#shaping-tracker-work).
Triage adds exactly one issue-type label (`bug` or
`enhancement`) and replaces `needs-triage` with exactly one readiness label when
scope and verification are complete. An epic uses `epic` and the
`ready-for-planning` state; deliverable issues use `ready-for-agent` or
`ready-for-human`. `pnpm check:triage` checks these rules; to check another
repository from the harness root, set `GH_REPO=owner/name`. Where the sub-issues
API is unavailable, list children as task-list items in the epic body
(`- [ ] #123`).

| Label | Meaning | Use |
| --- | --- | --- |
| `bug` | Existing behavior fails or regresses. | Reproducible defect. |
| `enhancement` | New behavior or capability requested. | Feature or improvement. |
| `needs-triage` | Maintainer evaluation still required. | Unreviewed or ambiguous issue. |
| `ready-for-agent` | Fully specified for autonomous implementation. | Gherkin acceptance criteria, scope, and verification path are complete. |
| `ready-for-human` | Requires human implementation or decision. | Needs unavailable access, judgment, or coordination. |
| `ready-for-planning` | Epic is ready to plan and track. | The only readiness state for epics; requires `epic` and at least one child issue. |
| `epic` | Parent issue for a larger outcome. | Group related deliverable issues using GitHub sub-issues. |
| `in-progress` | Someone is working on the issue. | Set by an [issue claim](#issue-claims), or added by hand. Not a readiness state. |

Write epics around an outcome, why it matters, acceptance criteria, scope and
non-goals, and known dependencies or risks. Write deliverable issues around one
bounded result, its acceptance criteria, and how to verify it. A
`ready-for-agent` issue states its acceptance criteria in Gherkin: at least one
`Scenario:` with `Given`, `When`, and `Then` steps, each on its own line. Triage
still judges the quality; the check sees only presence.

Use GitHub Projects to track initiatives that span multiple epics; a Project is
a planning view, not an epic issue. Use milestones for releases or date-based
targets. Use `theme:<name>` labels to group work by a recurring theme
across epics; themes do not replace parent/sub-issue relationships.

## Shaping tracker work

Read this section before creating or filing tracker issues.

Tracker work has three levels, linked as GitHub sub-issues:

- **Epic:** high-level planning for non-technical stakeholders, written in
  plain language without implementation detail. Its children are tasks; a
  nested epic is allowed for a stakeholder sub-outcome, and
  [backlog selection](../../harness-skills/backlog-select/SKILL.md) follows it.
- **Task:** technical planning for one deliverable: approach, interfaces,
  acceptance criteria, and verification. Every new task is a sub-issue of an
  epic. A task normally lands as one pull request and is what a session or
  `pnpm worktree` starts from.
- **Subtask:** optional. A sub-issue of a task that carries implementation-level
  detail, or splits a task too large for one pull request. Each subtask is a
  deliverable of its own; once a task has subtasks, start sessions from them
  and close the task when they are done. A subtask has no children.

Tasks and subtasks are deliverable issues: `bug` or `enhancement`, and
`ready-for-agent` or `ready-for-human`. Only epics use `epic` and
`ready-for-planning`.

Sizing rule: before filing a task, search the open epics and fit the task under
an existing one whenever its outcome covers the work. File a new epic, even for
a one-task request, only when none fits, and list the epics you ruled out in
the new epic's body. Add one task per pull request the request needs, all
linked before any implementation session starts. Issues filed before 2026-11-14
UTC may stay standalone until they are next triaged. A direction or design
decision that gates the build is a task under the epic, usually
`ready-for-human`, not a standalone issue beside it.

Entry: an issue whose scope and acceptance criteria the user approved in chat
may skip `needs-triage` and be filed ready, with its type label, readiness
label, and Gherkin criteria. File anything else, including issues an agent
proposes without that approval, as `needs-triage`. One exception: an
orchestrator auto run files a decision only the user can make as a
`ready-for-human` sub-issue of its epic; see
[auto mode](../../harness-skills/orchestrator/reference/mode-auto.md). Session setup and `pnpm
worktree` reject an issue that breaks these rules.

## Issue claims

Every agent signs in to GitHub as the owner, so an assignee cannot say which
session holds an issue. A claim does: the `in-progress` label plus an expiring
comment. Use `pnpm claim status|claim|renew|release|clear <owner/repo> <issue>`;
run it without arguments for the options, and see `src/issue-claim.ts` for the
protocol.

- Claims last 24 hours by default. Renew while work continues, and release after
  the change request merges or the work is abandoned.
- The label with no claim comment is the owner working by hand. Leave it alone.
- Never take over a stale claim. Report it, and run `pnpm claim clear` only when
  the owner agrees the work is abandoned.
- A claim says who is working, not whether an issue may be picked: readiness
  labels decide that, and the board decides order.
- Claiming moves the issue to `In Progress` on the Portfolio Backlog board when
  `gh` has the `project` scope; otherwise the command says why it did not. After
  a claim expires or is cleared, set the board Status by hand.

## Priority and rank

The owner's Portfolio Backlog GitHub Project board is the priority source for
configured projects. A project adopts it by putting its open issues on the
board and retiring repository `priority:` labels; after that, add each new issue
to the board when it is triaged. A project with no board items has not adopted
it yet, so its issues are not `Unreviewed`.

| Priority | Meaning |
| --- | --- |
| `P0` | Urgent: breaks use, risks data loss or security, or blocks other work; do before anything else. |
| `P1` | High value for the current goal; do next. |
| `P2` | Normal backlog: valuable, no urgency. |
| `P3` | Low: nice to have or speculative. |
| `Unreviewed` | Priority not assessed yet; unknown, never treated as low. Separate from the `needs-triage` label, which is about readiness. |

Rank within a priority is the board's manual item order: higher on the board
ranks first. Reorder by dragging in a view with no sort, or with the
`updateProjectV2ItemPosition` GraphQL mutation. Read rank from the API with
`items(orderBy: {field: POSITION, direction: ASC})`. Priority and rank are independent of readiness:
labels decide whether an issue may be picked, the board decides which first.

For choosing what to work on next, route
`pnpm capabilities route <provider> backlog-select` and use the
[backlog selection skill](../../harness-skills/backlog-select/SKILL.md).
It selects an epic and a parallel slice using live priority, board ranking, and
readiness evidence. Readiness labels establish eligibility; they do not establish
priority. A selection request returns a recommendation; an implementation request
continues through the existing contribution or project-session workflow.
