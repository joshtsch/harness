# Fix categories

Pick the category the evidence points to, and name that evidence in the report.
When two fit, report the one the isolation result supports and mention the
other.

| Category | Evidence | Fix direction |
| --- | --- | --- |
| Timeout under load | Error says the test timed out; duration under load near the timeout, far lower alone | Make the test cheaper (fewer spawned processes, smaller fixtures, no real crypto or network setup per test); raise its timeout only to its measured worst case |
| Shared state or order dependence | Wrong value rather than a timeout; failure depends on which files ran with it; passes alone | Reset module, global or file-system state per test; give each test its own temporary directory and fixtures |
| Real timers or dates | Assertion involves times, dates or durations; fails near midnight, a month edge or a DST change, or in another time zone | Inject a clock or use fake timers; pin the time zone in the test |
| Network | `ECONNREFUSED`, `ENOTFOUND`, fetch or socket errors | Stub the remote call; bind test servers to port 0 |
| Shared local database | Duplicate keys, unexpected row counts, deadlocks or missing rows; other worktrees or suites use the same local stack | Give each test unique data and clean up only its own rows; serialize the database-backed files that cannot share |
| Browser focus or timing | A browser test (Storybook, Playwright) asserts focus, animation or visibility right after an action; fails only with many browser pages at once | Wait for the expected state (`waitFor`, `findBy…`, `expect.poll`) instead of a fixed tick; assert focus on the element, not on window focus |

## Worked examples

These come from real reports on 2026-12-02. They show how evidence maps to a
category; they are not fixed by this skill.

### Harness: vitest timeouts under parallel load

Sessions reported 13 harness vitest tests that time out under parallel load
and pass alone. A measured run at `origin/main` e285f12, with 8 to 23 other
test processes from other sessions on the 8-core host, found 31 to 41 failures
in each of three full runs, all at Vitest's default 5000 ms `testTimeout`.
Rerun file by file, `tests/project-inventory.test.ts` passed 48 of 48, so it is
**timeout under load**. Files such as `tests/accounts-cli.test.ts` and
`tests/start-project.test.ts` still timed out alone, because each test spawns
`pnpm` or `git` processes and takes 3 to 4 s even alone: these are
**host-bound** and near timeout. The fix direction is the same for both:
spawn fewer processes per test, or give the spawning files a timeout matching
their measured worst case. A rerun on a quiet host separates the two classes.

### household-finance: Categories "Add Form Empty" Storybook story

The `AddFormEmpty` play function in `packages/web/stories/Categories.stories.tsx`
clicks "Add category" and at once expects the Name field to have focus, then
expects the button to regain focus after Cancel. It failed once in a full Storybook run (`pnpm test-storybook`,
many browser pages at once) and passed when the reviewer reran the Categories
stories. Evidence for **browser focus or timing**: a focus assertion, a
browser runner, a failure seen only with many pages open. Rerun it alone with
`vitest --project=storybook --run stories/Categories.stories.tsx -t "Add Form Empty"`
from `packages/web`.

### household-finance: add-account web tests under concurrency

The `node --test` add-account tests (`packages/web/tests/add-account*.test.ts`) pass alone and
fail when many test files run at once against the one local Supabase stack.
Before choosing **shared local database**, rerun the suite with
`NODE_TEST_CONCURRENCY=1`: passing serially but failing in parallel points to
shared rows or households; a timeout instead points to **timeout under load**.
Note in the report whether another worktree's tests used the same local stack
during the runs.
