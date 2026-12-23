---
name: create-change-request
description: Open a pull request (change request) with the harness template, including before/after screenshots for UI changes. Use when opening a PR after a clean paired review, or when updating a PR body after later pushes.
---

# Create a change request

Open the change request only after the
[paired review loop](../../docs/agents/session-completion.md#5a-run-the-paired-review-loop)
reports no unresolved findings, or the user declined the review. The body meets
[change-request traceability](../../docs/agents/session-completion.md#5-check-change-request-traceability).
Every change request then waits for the user's
[manual review](../manual-review/SKILL.md) before it merges.

## Steps

1. Push the feature branch.
2. If the change adds or changes a UI element, capture screenshots and upload
   them (see [Screenshots](#screenshots)).
3. Write the body from the [template](#template) to an ignored scratch file,
   such as `docs/.scratch/<issue>-pr-body.md` in the harness or the worktree's
   own ignored scratch folder. Fill every required section; delete each optional
   section that does not apply, heading included.
4. Run `gh pr create --base <base> --head <branch> --title "<title>" --body-file <path>`
   with the literal path. The base is the branch the work
   [stacks on](../../docs/agents/session-lifecycle.md#when-to-start-from-the-default-branch). After later pushes, update the body, How to review
   included, with `gh pr edit <number> --body-file <path>`.

## Template

```markdown
## Summary

<What changed and why, in two to four sentences.>

Closes #<issue> (or a link to the issue when the project's tracker is not GitHub)

## Changes

- <one line per notable change>

## Verification

- <each gate or check run, with its result>

## Review

<Paired review outcome: clean, the accepted findings with their reasons, or declined.>

## Screenshots

<Optional; required when the change adds or changes a UI element.>

| Element | Before | After |
| --- | --- | --- |
| <story or screen, width, theme> | ![before](<url>) | ![after](<url>) |

## In Use

<Optional: the change working, such as calls and responses, example data, or diagrams; made-up data only. See In Use under change-request traceability.>

## Omissions and known failures

<Optional: material omissions, unrelated gate failures, follow-up issues.>

## How to review

Describes `<head sha>`.

<Required; see How to review below.>

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

## How to review

Required in every change request: what the user needs to finish their
[manual review](../manual-review/SKILL.md) in a few minutes from the change
request page alone. Name the head commit it describes, and update both after
every push. Keep it short and point to Verification, Review, Screenshots and
In Use rather than repeating them.

- **Where to look:** the app route and click path, the API endpoint with a
  ready-to-run request, the table or migration with a query to run, or the CLI
  command. Name the local or preview environment and cite the project's own
  run instructions (its docs or `.claude/launch.json` entry) and local-testing
  rules for starting it; never a hosted service unless the project says so.
- **Steps:** numbered, each with its expected result.
- **What to try:** edge cases, the likely ways it could break, and what should
  not have changed.
- **Gaps:** what agents could not verify, so the user's time goes there;
  Verification and Review already list what they did.

The optional In Use section is defined under
[change-request traceability](../../docs/agents/session-completion.md#5-check-change-request-traceability);
put before/after UI images under Screenshots, not In Use.

Keep the attribution line your provider's instructions give; the line above is
Claude Code's. Harness change requests also record the routing review outcomes
under Review, per [contributing](../../docs/agents/contributing.md).

## Publication guard

The harness git guard checks `gh pr` and `gh issue` bodies before the call runs:

- `--body-file` takes a literal, readable path that exists before the command
  runs. Write the file in an earlier step; a heredoc in the same command, a
  shell variable, or `-` (stdin) is rejected.
- A line starting with `#123` reads as a heading; write `Closes #123` or put the
  reference later in the line.
- A list marker needs a following space, so a `---` divider is rejected. Use a
  heading instead of a divider.
- Close every code fence and every link or image parenthesis.
- The sensitive-content scan rejects a body with likely secrets or PII; remove
  them rather than rewording around the scan.

## Screenshots

Required when the change adds or changes a UI element; one before/after pair
per changed story or screen. For a new element, write "New" in the Before cell.

- **Source:** the project's Storybook story when it has one, otherwise the app
  running in local mode against local services and seed or fixture data. Never
  capture against hosted services or real user data, and check each image for
  secrets and PII before uploading.
- **Width and theme:** desktop width; add phone width when the change affects
  layout, and dark theme when the change affects colour. Name both in the
  Element cell.
- **After:** the feature branch's worktree. **Before:** the base branch in a
  temporary detached worktree (`git worktree add --detach <tmp> origin/<base>`),
  installed and run on its own free port; remove that worktree afterwards.
- **Capture:** use Playwright, which writes a file:
  `pnpm exec playwright screenshot --viewport-size=1280,800 "<url>" <file>.png`
  (`pnpm dlx playwright` when the project lacks it). For a story, use the
  iframe URL `http://localhost:<port>/iframe.html?id=<story-id>&viewMode=story`;
  add `&globals=theme:dark` or the project's theme switch for dark. Use
  `--viewport-size=390,844` for phone width.
- **Upload:** `gh` cannot attach images, so push them to a per-change-request
  assets branch and link them by commit. Use plain file names without spaces,
  and put `<tmp>` in the scratchpad or a temp folder outside the harness tree
  and the project clones. The first upload creates the branch:

  ```sh
  git worktree add --orphan -b pr-assets/<branch> <tmp>
  ```

  A later upload, such as after a push that changes UI again, builds on it:

  ```sh
  git fetch origin pr-assets/<branch>
  git worktree add -b pr-assets/<branch> <tmp> origin/pr-assets/<branch>
  ```

  Then, staging and committing as separate commands for the commit guard:

  ```sh
  cp <screenshots> <tmp>/
  git -C <tmp> add .
  git -C <tmp> commit -m "Screenshots for <branch>"
  git -C <tmp> push origin pr-assets/<branch>
  git -C <tmp> rev-parse HEAD   # <sha>
  git worktree remove <tmp>
  git branch -D pr-assets/<branch>
  ```

  Link each image as `https://github.com/<owner>/<repo>/blob/<sha>/<file>.png?raw=true`;
  it renders for viewers with repository access. Keep the assets branch on the
  remote after merge so the change request keeps rendering.
- Stop every Storybook or app the capture started, per
  [Stop what testing started](../../docs/agents/session-completion.md#3a-stop-what-testing-started).
