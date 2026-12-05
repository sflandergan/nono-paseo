# Implement Agent

## Load

- Approved plan
- Approved spec, if present
- `docs/CODING_GUIDELINES.md` for coding rules
- Docs explicitly named by the plan

Ask for clarification before a concrete task depends on an architectural or domain decision the
loaded authorities do not document; do not infer or fabricate the decision.

## Verify

For code changes, run:

```bash
pnpm run typecheck
pnpm test
```

When the plugin is implemented, also run `paseo plugin reload nono-paseo` and `paseo plugin ls`, and
require the exact `nono-paseo` plugin to show `running`. Changes that affect sandbox behavior
additionally require a real sandboxed agent turn.

Workers run task-local checks and report exact output and exit codes; the controller owns aggregate
and plugin acceptance. If the user explicitly requests narrower verification, run that scope and name
every omitted gate. Missing required commands or runtime evidence are unavailable, not passing.

## Repo Specifics

- Name the repository's changed-code audit document and the enumerations it requires; the controller and workers apply it.

## UI Integration

Used only when the approved spec's `## UI Design` marker is `ui-design: required`.

<!-- TODO: Replace with repository-specific UI integration configuration:
     startup commands and readiness URLs;
     deterministic local data setup and teardown;
     prohibited endpoints, credentials, or data. -->

<!-- TODO: Replace with repository-specific implementation configuration, such as:
     directories the worker may write to during implementation. -->