# Testing and Verification

This document is the repository's single verification authority. It distinguishes what is currently
available from what plugin implementation will add.

## Current repository

The private pnpm package provides `pnpm run typecheck` and `pnpm test`; both are the baseline for code
changes. `pnpm test` runs Node's built-in test runner and currently has no tests. Documentation-only
changes require no application checks.

Installed Bats helper suites are separate from the plugin test suite. Run them only when their helper
behavior or fixtures change.

## Future plugin code

Once the plugin is implemented, the full gate is:

1. `pnpm run typecheck`
2. `pnpm test`
3. `paseo plugin reload nono-paseo`
4. `paseo plugin ls`

Acceptance requires the exact plugin to reach `running`. Changes that affect sandbox behavior
additionally require a real sandboxed agent turn.

## Package tests

`pnpm test` runs the package suite with Node's built-in test runner. The approved task supplies the
exact focused command supported by that runner. Do not assume argument-forwarding syntax, add a
runner, or create a script just to make this guide executable.

## Testing rules

- Use TDD for behavior changes.
- Test at the lowest suitable owning layer. Higher-layer coverage must add a distinct composition or
  runtime boundary.
- Isolate test state.
- Assert concrete observable results rather than existence alone or logger calls.
- Name the triggering situation and expected behavior rather than change history.
- Do not test a tracked copy or model-string edit merely by duplicating its value.

## Installed helper tests

Bash, Bats, and their command dependencies must be available. Fixtures stay below
`${TMPDIR:-/tmp}/nono-paseo/` with restricted access, and GitHub interactions must be stubbed.

Integration-test logging, plugin test-runner selection, and UI preview adapters are not designed by
this setup round.

## Unavailable checks and responsibilities

A missing required script, install, or runtime is unavailable, not passing. For code work with
missing required checks, stop and request the missing scaffold or task context. Do not run plugin
reloads before the plugin is implemented.

Controllers own aggregate and plugin acceptance; workers run task-local checks and report exact
output and exit codes. Bugfix analysis runs only the narrow reproduction, not the implementation
baseline.

If narrower verification is explicitly requested, record what was not run. Do not silently waive
gates.
