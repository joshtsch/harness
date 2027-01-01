# Harness Contribution Workflow

Use [Completing a Session](session-completion.md) before reporting harness or
project work complete.

Harness changes are developed on feature branches, never directly on `main`.

1. Run the [repository-scope gate](repository-intake.md) before provisioning any repository or creating any issue, branch, or worktree. Inventory every repository the session may modify, classify each ownership boundary, and register every durable project in `projects.yml` or `projects.local.yml` before continuing.
2. Create or identify the originating issue in the classified repository, shaped per [Shaping tracker work](triage-labels.md#shaping-tracker-work). Record its repository and number in the work notes. Harness branches skip session setup, so check the issue has [Gherkin acceptance criteria](triage-labels.md) yourself; if it has none, offer the user a scenario before starting.
3. Fetch `origin/main`, then fast-forward the local `main` to it. Stop if the local branch has diverged or contains uncommitted changes.
4. Create a feature branch using the repository's provider prefix, `codex/` through Codex or `claude/` through Claude Code, and include the issue number when the provider supports it. Start it from the tip of the open harness stack, not `main`, unless [a fix is needed first](session-lifecycle.md#when-to-start-from-the-default-branch). Then [claim the issue](triage-labels.md#issue-claims) for that branch with `pnpm claim claim joshtsch/harness <number> --branch <branch>`, and stop if another session or the owner holds it.
5. Implement the change and run the [completion checks](session-completion.md#3-verify-and-review).
6. Review the diff with the [`knowledge-routing`](../../harness-skills/knowledge-routing/SKILL.md) skill (is each fact or rule in its authoritative source?) and the [`enforcement-routing`](../../harness-skills/enforcement-routing/SKILL.md) skill (is each new or changed rule enforced at the right level?). When the diff adds or reroutes a skill, also check it against [overlapping skills](skills-and-plugins.md#overlapping-skills).
7. Resolve or explicitly accept review findings.
8. Commit on the feature branch and run the [paired review loop](session-completion.md#5a-run-the-paired-review-loop) against the local branch until the review session reports no unresolved findings. Its review session runs the [readiness review](agent-roles.md#review-routing) against the branch it stacks on, or `main` when it is not stacked, covering correctness, documented standards and the originating GitHub issue or specification. If the user declines the paired review, run the readiness review yourself.
9. Open a GitHub merge request (shown as a pull request by GitHub) with the [`create-change-request`](../../harness-skills/create-change-request/SKILL.md) skill. It links the issue and includes verification results, the routing review outcomes, and the paired review outcome, plus an optional [In Use section](session-completion.md#5-check-change-request-traceability) when the change has something to show.

If an issue tracker outage prevents issue creation, record a redacted outage handoff under `docs/.scratch/` with the intended title, attempted operation, timestamp, and exact blocker. Mark the branch provisional; do not push or open a merge request until the issue is created and linked. A local commit is allowed only when the user explicitly authorizes a provisional commit, and it must not be presented as review-ready.

Do not open a merge request before the review is complete. It merges only
after the user's [manual review](../../harness-skills/manual-review/SKILL.md). Do not push directly to `main` or use the harness CLI to manage the harness repository itself.

## Completion rule

Requests to pick up, work on, or implement a backlog issue are end-to-end development requests. Selecting an issue or producing a locally verified patch is an intermediate state, not completion. Continue through the review loop and open the merge request after all review gates pass. Report completion only after the merge request exists, or state the exact blocker and next required action.

## Executable CI and required checks

The `Harness quality` workflow runs tests, typecheck, build, documentation policy,
changed Markdown validation, the capability inventory check, the references
check (`pnpm check:references`), and sensitive-content scanning and gitleaks on
committed PR changes. The runner installs `age` for the existing encryption integration tests. Required failures fail the job. CI uses the PR base and head commits;
it never treats an empty staging area as evidence that PR changes were scanned.

When the harness repository sets `LOCAL_GATES=allow`, `pnpm attest` on a clean
committed feature branch reruns tests, typecheck, build, documentation policy,
and the capability check, pushes the branch, and posts a `Local standards`
commit status. The PR run then skips those steps; the references check,
sensitive-content scanning, gitleaks and changed Markdown validation always run, and pushes to `main` run everything. See
[Local gate proof](repository-intake.md#local-gate-proof).

Portfolio `check:triage` and host `check:prereqs` stay separate from code-quality
CI: disclose unrelated triage failures during completion. Branch protection is
managed by `infrastructure/branch-protection.tf` in the existing harness HCP
workspace. A committed workflow or Terraform resource does not prove protection
is active; verify provider state and the actual PR check. Apply only a reviewed,
in-scope Terraform plan. See [infrastructure setup](../../infrastructure/README.md#required-ci-protection).
