# Domain Docs

This is a single-context repository.

## Before exploring

- Read `CONTEXT.md` at the repository root.
- Read ADRs under `docs/adr/` that touch the area being explored.

Use the vocabulary defined in `CONTEXT.md`. If a new domain concept is introduced, update the glossary through the domain-modeling workflow. Surface conflicts with existing ADRs instead of silently overriding them.

## CONTEXT.md is the glossary

Every upstream skill that names `GLOSSARY.md` or `GLOSSARY-MAP.md` (for example `domain-modeling`, `improve-codebase-architecture` and `codebase-design`) follows this rule. In any repository that has `CONTEXT.md` or `CONTEXT-MAP.md` and no `GLOSSARY.md`, `CONTEXT.md` stands in for `GLOSSARY.md` and `CONTEXT-MAP.md` for `GLOSSARY-MAP.md`: read and update them, and never create `GLOSSARY.md`. Repositories that already have `GLOSSARY.md` keep it.

Entries keep the upstream shape: `**Term**:`, a one- or two-sentence definition, then `_Avoid_:`. Unlike the upstream format, the harness `CONTEXT.md` groups terms under several `##` headings rather than one `## Language` heading, and also holds non-glossary prose such as the context-layer precedence rules. Add a term under the heading it belongs to and leave the prose alone.
