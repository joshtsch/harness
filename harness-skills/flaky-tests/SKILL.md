---
name: flaky-tests
description: Find and report flaky and slow tests in the harness or a registered project by running its suites repeatedly and each failure alone. Use when tests pass alone but fail under parallel load, fail at random, time out, or run slowly.
---

# Find flaky and slow tests

Run a target's test suites repeatedly, rerun every failure alone, and report
each flaky or slow test with its evidence and a fix category. This skill
observes: it runs tests and writes a report. Fixing a test is separate work,
started from an issue the user approves.

## Guardrails

- **Local only.** Run the commands the target documents as local. Skip any
  suite, flag or variable that reaches a hosted environment (such as a
  `--hosted` flag), and list it as skipped in the report.
- **Read-only on code.** Run with snapshot writing off: `CI=true` for Vitest
  and `node --test`, `--update-snapshots=none` for Playwright. If a suite
  behaves differently under `CI=true` (skips tests, changes reporter), note it
  in the report. Record
  `git status --porcelain` in the worktree before the first run and after the
  last; report any difference and leave it for the user.
- **Redacted evidence.** Quote the assertion or error line only. Replace
  anything credential-shaped (connection strings, tokens, keys) with
  `<redacted>`, per [Secrets and PII safety](../../docs/agents/data-safety.md).
- **Shared services stay up.** A local service the suite needs (such as a
  local database stack) is often shared by every worktree of the project. If
  it is already running, use it as it is: never stop, restart, reset, seed or
  migrate it. If it is down, start it with the target's documented start
  command. Afterwards stop it, per
  [Stop what testing started](../../docs/agents/session-completion.md#3a-stop-what-testing-started),
  only when step 2's check shows no other test process or worktree using it;
  if any does, or you can't tell, leave it running and say why in the report.

## 1. Pick the target and worktree

Accept `$flaky-tests [harness | <project>] [--runs <n>] [--slow <ms>] [--top <n>]`
or natural-language equivalents. Defaults: 3 runs, 5000 ms, top 10.

Resolve a project with `pnpm projects --json` from the harness root. Run in a
harness-managed worktree under the
[worktree root](../../docs/agents/project-configuration.md#worktree-root): the
branch in question when one is named, otherwise an existing clean worktree at
the default branch. Without one, ask which issue to create it under with
`pnpm worktree --parallel "test runs on the default branch"`, since a plain one
starts from the open stack. Choose a worktree no session is editing and no dev server is
serving from, so the runs neither disturb nor are disturbed by other work.

Read the target's `package.json` test scripts and runner config to list each
suite with its runner, timeout and parallelism settings. Done when every suite
is listed as run or skipped-with-reason.

## 2. Run each suite under load

Write all output under the harness's ignored `docs/.scratch/flaky-tests/<target>-<date>/`.
Before each run, count other test processes on the host
(`pgrep -f "vitest|node --test|playwright" | wc -l`; a count only, since full
command lines can hold secrets) and note other worktrees using the same local
service; record both as **confounds**.

Run each suite `--runs` times at its normal parallelism with a machine-readable
reporter and retries off, so a retry never hides a failure:

| Runner | Under load | Timings |
| --- | --- | --- |
| Vitest (incl. Storybook `--project=storybook`) | `vitest run --retry=0` | `--reporter=json --outputFile=<file> --reporter=default`: durations from `assertionResults[].duration`; failure lines from the default output, since the JSON may hold only `STACK_TRACE_ERROR` |
| `node --test` | the package script's own command, run directly | `--test-reporter=junit --test-reporter-destination=<file>` before the file arguments |
| Playwright | `playwright test --retries=0` | `--reporter=json` |

Done when each suite has `--runs` reporter files, or a recorded reason it
could not run (setup failure, missing service). A suite that cannot start, or
where most tests fail in every run, is a setup problem: report it, skip its
reruns and move on.

## 3. Rerun every failure alone

For each test that failed in any run, rerun it alone `--runs` times, noting
host load as in step 2: its file only, filtered to the test name (`vitest run
<file> -t "<name>"`, `node --test --test-name-pattern="<name>" <file>` with
concurrency 1, `playwright test <file> -g "<name>" --workers=1`). Record pass
count and duration for each. Above 10 failing tests in a suite, rerun each
failing file whole instead, and say so in the report: the file runs alone
while its own tests still share it.

Classify:

- **Flaky:** passed and failed across identical runs under load.
- **Load-only:** failed in every run under load, passed every time alone.
- **Broken:** failed under load and alone on a quiet host. Not flaky; list it
  separately.
- **Host-bound:** timed out alone too, but only while confounds loaded the
  host. Its duration alone is the finding: report it as near timeout.
- Any other mix (mixed results alone, or a non-timeout failure alone under
  confounds) is **flaky**: report both counts and recommend a rerun on a quiet
  host.

Done when every failing test has an isolation result.

## 4. Find slow tests

From the passing runs, take each test's median duration. Report tests above
`--slow`, or the `--top` slowest when fewer exceed it. Flag as **near timeout**
any test whose slowest duration under load reaches half its timeout: these are
the next flakes. For a load-only timeout, compare its duration alone with its
duration under load; the ratio shows how much load costs.

## 5. Assign a fix category

Give each flaky or load-only test one category, citing the evidence that
points to it. Use [fix categories](reference/fix-categories.md) for signatures
and worked examples.

## 6. Clean up and report

Stop the test runners this skill started. Stop a shared service it started
only as the guardrail above allows. Confirm the worktree's `git status`
matches the first record.

Return the report in chat and save it beside the run output:

```markdown
## Flaky and slow tests: <target> @ <branch> <short-sha>, <date>

Runs: <n> under load (<parallelism>), failures rerun <n>× alone. Suites skipped: <suite: reason>.
Confounds: <other test process count, or none>. Shared services: <each local service the tests use, "already running", "started and stopped by this skill", or "started by this skill, left running because <reason>"; or none>. Worktree unchanged: <yes | files>.

### Flaky and load-only
| Test | Suite | Under load | Alone | Median / max under load | Alone | Category |
| --- | --- | --- | --- | --- | --- | --- |
| `<file> > <name>` | <suite> | 1/3 pass | 3/3 pass | 4.8 s / 5.0 s (timeout 5 s) | 0.9 s | timeout under load |

Failure: `<file>:<line>` <assertion or error line, redacted>

### Broken and host-bound
<test, class, error line, duration alone; or none>

### Slow (threshold <ms>, or slowest <n>)
| Test | Suite | Median | Max | Timeout | Near timeout |

### Recommendations
<one line per root cause: the category, the tests it covers, the fix direction>
```

Group tests that share a root cause into one recommendation.

## 7. Offer tracker issues

Offer to draft one issue per root cause, not per test, in the target's tracker,
shaped per [Shaping tracker work](../../docs/agents/triage-labels.md#shaping-tracker-work)
with the report rows as evidence. Show the drafts and file only after the user
approves them; an unapproved draft stays in chat.
