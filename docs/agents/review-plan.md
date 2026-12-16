# Review Plan Agent

## Load

- Spec and/or plan under review
- User-provided notes
- `docs/TESTING.md` for testing rules
- `docs/CODING_GUIDELINES.md`, to check planned module, type, and value-object design against its
  "Domain language and structure" rules
- `docs/ARCHITECTURE.md` for architecture guidance
- `CONTEXT-MAP.md` and `docs/contexts/README.md`, plus relevant
  `docs/contexts/<context>/CONTEXT.md` glossaries when they exist, to check domain language;
  `docs/adr/index.md` for documented decisions
- Area docs listed below when the reviewed work touches that area

Ask for clarification before a concrete task depends on an architectural or domain decision the
loaded authorities do not document; do not infer or fabricate the decision.

## Repo Specifics

- Check production module, type, and exported function names, not only test names, against the
  glossary and `docs/CODING_GUIDELINES.md`. A missing "Domain model" section, a term the committed
  glossary does not define, or a deferred glossary update is a blocking finding.

## Area Docs

- `docs/CI.md` when the work touches `.github/` workflows or CI behavior