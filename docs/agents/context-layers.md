# Context layers

A [context layer](../../GLOSSARY.md#agent-context) is a bounded category of instructions or facts that shapes agent work. This document owns how the layers resolve and what each one may hold.

## Precedence

Context layers resolve from highest to lowest precedence: policy, domain, workflow, mode, skill, session, then memory. Higher layers constrain lower layers. A conflict within one layer is unresolved and fails closed. A lower layer cannot override or promote itself over a higher layer.

## Layer contract

Each context layer has one purpose and exclusion boundary:

- `policy` defines non-negotiable safety, permission, and workflow limits. It excludes preferences and task-specific facts.
- `domain` defines canonical terms and relationships. It excludes execution procedure and session state.
- `workflow` defines lifecycle steps, checkpoints, and required evidence. It excludes domain meaning and personal preferences.
- `mode` defines session-wide operating posture. It excludes task-specific procedures and cannot override policy or workflow.
- `skill` defines one bounded task procedure. It excludes unrelated task behavior and cannot widen active authority.
- `session` defines current issue, project, worktree, tools, and transient state. It excludes durable policy and global memory.
- `memory` contains evidence-backed observations and candidate improvements. It excludes secrets, PII, transcripts, and authority to change higher layers.
