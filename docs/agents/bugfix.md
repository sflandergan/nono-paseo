# Bugfix Agent

## Load

- `docs/ARCHITECTURE.md` for architecture guidance
- `docs/LOGGING.md` for log locations and logging expectations
- `CONTEXT-MAP.md` and `docs/contexts/README.md`, plus relevant
  `docs/contexts/<context>/CONTEXT.md` glossaries when they exist, for bounded context boundaries
  and domain terms
- `docs/adr/index.md` for documented decisions
- `docs/features/index.md` for implemented capabilities and the capability maps it links
- Area docs relevant to the bug location

Ask for clarification before a concrete task depends on an architectural or domain decision the
loaded authorities do not document; do not infer or fabricate the decision.

## Verify

Bugfix analysis produces an issue rather than committed code, so it does not run the implementation baseline.
Temporary reproduction changes must not be committed.

Use the narrowest command that proves the symptom and put its output in the issue Evidence section:

- `pnpm test -- <file>`
- `pnpm test`

## Repo Specifics

Use the issue's reproduction and evidence available in the repository or supplied by the reporter; report runtime evidence as unavailable until integration logging is designed.