# Implement Task Agent

## Load

- Spec and plan excerpts provided by the implement controller
- `docs/CODING_GUIDELINES.md` for coding rules
- The relevant `docs/contexts/<context>/CONTEXT.md` glossary, for names of new modules and types
- Docs explicitly named by the task

Ask for clarification before a concrete task depends on an architectural or domain decision the
loaded authorities do not document; do not infer or fabricate the decision.

## Verify

Run the exact focused pnpm commands the approved task supplies, and use `pnpm test` only when the
task calls for the configured package suite.

Report each command, its output, and its exit code. If the task requires a script or context that is
missing, report that check unavailable and return `NEEDS_CONTEXT` or `BLOCKED`; unavailable is not a
pass. When the controller explicitly narrows verification, name the checks that were not run.
