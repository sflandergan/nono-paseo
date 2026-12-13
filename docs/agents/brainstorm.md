# Brainstorm Agent

## Load

- `docs/ARCHITECTURE.md` for architecture guidance
- `CONTEXT-MAP.md` and `docs/contexts/README.md`, plus relevant
  `docs/contexts/<context>/CONTEXT.md` glossaries when they exist, for bounded contexts and domain
  terms
- `docs/adr/index.md` for documented decisions
- `docs/features/index.md` for implemented capabilities and the capability maps it links
- Area docs listed below when the feature touches that area

Ask for clarification before a concrete task depends on an architectural or domain decision the
loaded authorities do not document; do not infer or fabricate the decision.

## Repo Specifics

- Name the spec's architecture units and module after glossary terms, organized by domain concept
  rather than by processing stage.
- When the spec introduces or renames a domain term, update the context glossary in the same
  session. A spec never states that the glossary "will be updated later".

## Area Docs

<!-- Add project-specific area docs here. -->
