---
name: manual-review
description: Gate every merge on the user's manual review of the change request's exact head commit, and keep the review list of open change requests. Use before merging any change request, when the user says they reviewed one, after a push to a reviewed change request, or when reporting which change requests await review.
---

# Gate merges on the user's manual review

Every change request merges only after the user's manual review of its exact
head commit. No change skips this gate; skipping would need a strict gate that
does not exist yet.

## The rule

- The user's review, given in chat for a change request at a named head commit,
  is the merge approval. Merge it without asking again, as long as its head is
  still that commit and the
  [merge checks](../../docs/agents/session-completion.md#6-merge-and-synchronize)
  pass. No mode, auto permission or earlier approval of another change request
  stands in for it.
- A new commit after the review voids it. The change request goes back on the
  review list until the user reviews the new head.
- Paired and other agent reviews run first and do not satisfy this gate.
  Provider comments, labels and approvals cannot prove the user reviewed,
  because agents act through the user's account and authors cannot approve
  their own change requests. Only the user's own chat message counts.

## Prepare the review

Every change request carries a **How to review** section, written with
[`create-change-request`](../create-change-request/SKILL.md#how-to-review),
naming the head commit it describes. When you open or push to a change request,
tell the user it needs their manual review and link it.

## Record the review

1. Check that the change request's head is the commit the user reviewed
   (`gh pr view <number> --json headRefOid`). If it moved, tell the user the
   review is void and which commit they need to review.
2. Optionally comment on the change request as the audit trail:
   "Manually reviewed by the owner at `<sha>` (recorded from chat)."
3. Merge per the project's merge steps, such as the orchestrator's section 5.

## Review list

Keep a running list of every open change request you manage:

| Change request | Head commit | Paired review | Manual review |
| --- | --- | --- | --- |
| link | short SHA | clean, findings open, or declined | not reviewed, approved at `<sha>`, or voided by `<sha>` |

Update it on every push, review and merge. An orchestrator shows it in each
status report; other sessions show it when they report a change request ready.
