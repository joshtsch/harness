# Action list template

The spin-off session's first message to the user, and the top of the handoff.
The session re-sends it, updated, whenever an item is done or a new one
appears. Fill every `<...>`; drop a section that would be empty.

Ordering rules, applied top to bottom:

1. Anything that blocks agent work (a command only the user may run, an
   approval card, a credential) comes first, because every minute it waits
   idles a session.
2. Then PR reviews, in review-queue order. Each is "Review #<n> at <short
   sha>", never "Merge #<n>", with its state from the
   [manual-review](../manual-review/SKILL.md) list. It links to the PR's
   "How to review" section (from the
   [create-change-request](../create-change-request/SKILL.md) template) with
   its rough review time. If a PR lacks that section, ask the PR's session to
   add it before listing the PR.
3. Then scope approvals (`needs-triage` issues), then open product decisions.
4. One action per item. If an item needs two actions, split it.
5. Each item says what happens next once it is done, so the user sees why
   the order matters.

```markdown
# <project>: what needs you (<YYYY-MM-DD>)

<N> things need you. Do them in this order; I'm working on the rest meanwhile.

## Do now, in order

1. [ ] **<Verb> <object>**: <one line on what it is>.
       How: `<command>` | [<PR or issue #>](<url>) | answer in chat
       Unblocks: <what starts or finishes once this is done>.
2. [ ] **Review #<n> at <short sha>**: <one line on what it changes>.
       How: [How to review](<PR url>) (about <minutes> min), then tell me in chat
       Review state: not reviewed | approved at `<sha>` | voided by `<sha>`
       Unblocks: I merge it once you've reviewed it.

## Decide when you can

- [ ] **<Question as a yes/no or A/B choice>** ([#<issue>](<url>)).
      My recommendation: <option>, because <one reason>.

## I'm handling, no action needed

- <What I'm doing> ([#<PR or issue>](<url>)): <state>.

## Parked

- <Item> ([link](<url>)): <why it is parked and what would restart it>.

Full detail: `<handoff path>`
```
