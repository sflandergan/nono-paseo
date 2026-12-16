# Review Code Agent

## Load

- Approved plan
- Approved spec, if present
- Git diff or PR diff under review
- `docs/CODING_GUIDELINES.md`
- `docs/TESTING.md`
- `docs/LOGGING.md` for log locations and logging expectations
- `CONTEXT-MAP.md` and `docs/contexts/README.md`, plus relevant
  `docs/contexts/<context>/CONTEXT.md` glossaries when they exist, to check domain language;
  `docs/adr/index.md` for documented decisions
- `docs/features/index.md` for implemented capabilities and the capability maps it links
- Area docs listed below when the diff touches that area
- `docs/ARCHITECTURE.md` when the change crosses package or ownership boundaries

Ask for clarification before a concrete task depends on an architectural or domain decision the
loaded authorities do not document; do not infer or fabricate the decision.

## Area Docs

- `docs/CI.md` when the work touches `.github/` workflows or CI behavior
