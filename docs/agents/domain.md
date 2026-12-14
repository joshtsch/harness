# Domain Docs

This is a single-context repository.

## Before exploring

- Read `CONTEXT.md` at the repository root.
- Read ADRs under `docs/adr/` that touch the area being explored.

Use the vocabulary defined in `CONTEXT.md`. If a new domain concept is introduced, update the glossary through the domain-modeling workflow. Surface conflicts with existing ADRs instead of silently overriding them.

## CONTEXT.md is the glossary

Upstream skills (`domain-modeling`, `improve-codebase-architecture`, `codebase-design`) name `GLOSSARY.md` and `GLOSSARY-MAP.md`. In any repository that has `CONTEXT.md` or `CONTEXT-MAP.md` and no `GLOSSARY.md`, read and update that file in their place, and never create `GLOSSARY.md`. Repositories that already have `GLOSSARY.md` keep it.

Entries keep the upstream shape: `**Term**:`, a one- or two-sentence definition, then `_Avoid_:`. Unlike the upstream format, the harness `CONTEXT.md` groups terms under several `##` headings rather than one `## Language` heading, and also holds non-glossary prose such as the context-layer precedence rules. Add a term under the heading it belongs to and leave the prose alone.
