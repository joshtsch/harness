# Agent Instructions

This harness coordinates work across independent Git repositories; it owns orchestration, not project code. Hooks, setup commands, and checks enforce most rules and say how to recover when they block. For any other procedure, open the one page you need from the [documentation map](docs/agents/README.md); domain vocabulary lives in [GLOSSARY.md](GLOSSARY.md).

## Boundaries

- Never expose secrets, credentials, raw MCP output, or PII, and never send or publish anything the user's request does not authorize. See [Secrets and PII safety](docs/agents/data-safety.md).
- Change files only on a feature branch in a worktree outside the harness tree, never in a default clone.
- Change infrastructure through Terraform; complete the [coverage gate](docs/agents/infrastructure.md#terraform-coverage-gate) before any other write tool.

## Harness conventions

- Start new work, related or not, from the branch of the change request awaiting review. Start from the default branch only for [a fix that is needed first](docs/agents/session-lifecycle.md#when-to-start-from-the-default-branch).
- Register private projects in ignored `projects.local.yml`, the overlay of public `projects.yml`.
- Before recommending or adding an external provider, run `pnpm accounts --project <name>` and prefer an in-scope paid account, or say why not.
- Before filing an issue, find the epic it belongs under, then follow [Shaping tracker work](docs/agents/triage-labels.md#shaping-tracker-work).
- Show memory capture as a [dry run](docs/agents/harness-memory.md#dry-run-first-memory-changes) and wait for the user's approval before writing.
- Keep temporary handoffs and recovery notes in ignored `docs/.scratch/`.
- Resolve which skill to use with `pnpm capabilities`; an unresolved route fails closed. Before reporting a skill unavailable, read [skill and plugin guidance](docs/agents/skills-and-plugins.md).
- Start another session with its `cwd` at the harness root, and name any project worktree in its brief.
- In a repository with `CONTEXT.md` and no `GLOSSARY.md`, follow [the legacy glossary rules](docs/agents/domain.md#legacy-contextmd) before recording a term.
- Commit, then run `$paired-review`; open the change request with `$create-change-request` only once nothing is unresolved, and review again after each push. Before reporting work complete, follow [Session completion](docs/agents/session-completion.md).
