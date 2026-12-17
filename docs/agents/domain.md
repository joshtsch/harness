# Domain Docs

This is a single-context repository.

## Before exploring

- Read `GLOSSARY.md` at the repository root.
- Read ADRs under `docs/adr/` that touch the area being explored.

Use the vocabulary defined in `GLOSSARY.md`. If a new domain concept is introduced, update the glossary through the domain-modeling workflow. Surface conflicts with existing ADRs instead of silently overriding them.

## Legacy CONTEXT.md

Every upstream skill that names `GLOSSARY.md` or `GLOSSARY-MAP.md` (for example `domain-modeling`, `improve-codebase-architecture` and `codebase-design`) follows the rules in this section. `GLOSSARY.md` and `GLOSSARY-MAP.md` in the upstream GLOSSARY-FORMAT are the current pattern. A repository that has `CONTEXT.md` or `CONTEXT-MAP.md` and no `GLOSSARY.md` uses the legacy pattern.

### Offer to convert

Before such a skill first writes a term to a legacy repository's glossary in a session, offer the user one conversion to the current pattern, and wait for the answer. Reading the legacy file as the glossary needs no offer. Ask once per repository per session; whatever the answer, do not raise it again in that session.

If the user accepts, convert in its own commit, before recording the first term, on the feature branch and under the contribution rules the repository already uses:

1. Move every term entry into `GLOSSARY.md` in GLOSSARY-FORMAT: a `# <Context>` title, a one- or two-sentence description, then `## Language`, with the existing groupings kept as subheadings under it. With `CONTEXT-MAP.md`, rename it to `GLOSSARY-MAP.md` and each context's `CONTEXT.md` to `GLOSSARY.md` the same way.
2. Move prose that is not a term definition to the document that owns that knowledge, choosing it with [`knowledge-routing`](../../harness-skills/knowledge-routing/SKILL.md).
3. Delete `CONTEXT.md`, then update every reference that `git grep` finds to `CONTEXT.md` or `CONTEXT-MAP.md`: links and anchors, documentation policy and its tests, scripts, and evaluation fixtures. Point each one at `GLOSSARY.md`, or at the prose's new home.
4. Run the repository's checks and tests.

If the user declines, keep the legacy file in place: `CONTEXT.md` stands in for `GLOSSARY.md` and `CONTEXT-MAP.md` for `GLOSSARY-MAP.md`. Read and update them, and never create `GLOSSARY.md` beside them. Entries keep the upstream shape: `**Term**:`, a one- or two-sentence definition, then `_Avoid_:`. A legacy file may group terms under several `##` headings and hold non-glossary prose: add a term under the heading it belongs to and leave the prose alone.

Repositories that already have `GLOSSARY.md` keep it, and get no offer.

History: the harness itself used a legacy `CONTEXT.md` until the owner accepted this conversion on 2026-12-16 ([#363](https://github.com/joshtsch/harness/issues/363)). Its terms moved to `GLOSSARY.md` and its context-layer precedence rules and layer contract to [context-layers.md](context-layers.md).
