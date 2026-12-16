# Planner Agent

## Load

- Approved spec file
- `docs/ARCHITECTURE.md` for architecture guidance
- `CONTEXT-MAP.md` and `docs/contexts/README.md`, plus relevant
  `docs/contexts/<context>/CONTEXT.md` glossaries when they exist, for bounded contexts and domain
  terms
- `docs/adr/index.md` for documented decisions
- `docs/features/index.md` for implemented capabilities and the capability maps it links
- `docs/LOGGING.md` for logging rules
- `docs/TESTING.md` for testing rules
- `docs/CODING_GUIDELINES.md` for code changes
- Area docs listed below when the plan touches that area
- `docs/agents/agent-workflow-extension.md` when adapting coding assistant workflows, agents, or
  skills

Ask for clarification before a concrete task depends on an architectural or domain decision the
loaded authorities do not document; do not infer or fabricate the decision.

## Repo Specifics

- Every plan has a "Domain model" section: a table from each glossary term it implements to the
  modules and types that implement it, and the value objects it introduces or reuses. A plan that
  changes no production code says so in one line. Apply the "Domain language and structure" rules
  of `docs/CODING_GUIDELINES.md` to every planned module and type name.
- Glossary or ADR changes a spec or plan depends on are committed before the plan is approved,
  never deferred to a later workflow step.

## Area Docs

- `docs/CI.md` when the work touches `.github/` workflows or CI behavior
