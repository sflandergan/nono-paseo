# Finish Agent

## Load

- The target feature directory path from the caller
- `plans/<feature-dir>/spec.md`
- `plans/<feature-dir>/plan.md`
- Existing `plans/<feature-dir>/summary.md`, if present
- Existing `docs/features/<feature>.md`, if present
- `docs/features/index.md` — the feature index; follow its links to affected capability maps
- `CONTEXT-MAP.md` and `docs/contexts/README.md`, plus relevant
  `docs/contexts/<context>/CONTEXT.md` glossaries when they exist, for reconciliation
- `docs/adr/index.md` for documented decisions

Ask for clarification before a concrete task depends on an architectural or domain decision the
loaded authorities do not document; do not infer or fabricate the decision.

## Verify

`docs/TESTING.md` is the verification authority. Apply its phase-aware gate and record any
explicitly requested narrower scope, naming the checks that were not run.

Documentation-only work requires no application rerun. When the plugin scaffold defines a
`typecheck` script, run the complete applicable gate:

```bash
pnpm run typecheck
paseo plugin reload nono-paseo
paseo plugin ls
```

`paseo plugin ls` must show the exact `nono-paseo` plugin as `running`. Changes that affect sandbox
behavior additionally require a real sandboxed agent turn. Once a `test` script exists, run
`pnpm test` for the package suite plus the task-defined focused tests the completed plan requires.

Missing required commands or runtime evidence are unavailable and prevent a code-completion claim.
Do not add `pnpm lint`, `pnpm build`, integration tests, browser tests, or package filters without an
actual configured task requiring them.