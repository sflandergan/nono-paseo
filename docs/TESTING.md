# Testing and Verification

This document is the repository's single verification authority.

## Repository gate

Code changes require all four package commands, in this order:

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run build`
4. `pnpm test:integration`

`pnpm test` is the unit suite: Node's built-in test runner over
`test/runtime-security/profile-application/*.test.ts`. `pnpm test:integration` is separate and runs
the built `dist/`, so the build must precede it. The approved task supplies the exact focused command
supported by that runner; do not assume argument-forwarding syntax, add a runner, or create a script
just to make this guide executable.

Documentation-only changes require no application checks.

`pnpm test:integration` rejects a `dist/` containing anything except `index.server.ts` and
`paseo-plugin.json`, or an `index.server.ts` older than any `src/**` file. Rebuild before installing.

## Integration gate

`pnpm test:integration` uses Testcontainers to build a disposable image, copy the built artifact, and
run a disposable daemon as an unprivileged user with capabilities dropped and `no-new-privileges`.
It exercises the plugin CLI and a real sandboxed OpenCode turn against that daemon only. The gate's
`PASEO_HOME` is an ordinary home outside the workspace, `/tmp`, and every effective pack grant, so
the generated OpenCode runtime directory is outside all write-capable grants.

The exact plugin must report `status: "running"` after reload and `enabled: true, status: "running"`
in `paseo plugin ls`; install-time status is not part of the gate. On failure the suite emits bounded
container and daemon diagnostics; credentials are not logged.

## Testing rules

- Use TDD for behavior changes.
- Test at the lowest suitable owning layer. Higher-layer coverage must add a distinct composition or
  runtime boundary.
- Isolate test state.
- Assert concrete observable results rather than existence alone or logger calls.
- Name the triggering situation and expected behavior rather than change history.
- Do not test a tracked copy or model-string edit merely by duplicating its value.

## Unavailable checks and responsibilities

Docker or kernel enforcement that is unavailable is unavailable or failing, never a successful
skipped assertion. A missing required command, install, or built artifact is likewise unavailable,
not passing; do not substitute a mock, an unsandboxed command, or a skip.

Do not run plugin reload/status, real sandboxed turns, or daemon cleanup against a user's existing
daemon. Controllers own aggregate and plugin acceptance; workers run task-local checks and report
exact output and exit codes. Bugfix analysis runs only the narrow reproduction, not the
implementation baseline.

If narrower verification is explicitly requested, record what was not run. Do not silently waive
gates.

## Evidence

Dated run facts and acceptance records live in the [review round 02
evidence](../plans/2026-12-06-opencode-nono-bootstrap/review-rounds/02/evidence.md).
