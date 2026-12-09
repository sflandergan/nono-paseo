# Testing and Verification

This document is the repository's single verification authority. It covers the unit suite and the
separate disposable-daemon integration gate.

## Repository baseline

Code changes require all four package commands, in this order:

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run build`
4. `pnpm test:integration`

`pnpm test` is the unit suite: Node's built-in test runner over
`test/runtime-security/profile-application/*.test.ts` (52 tests at the 2026-12-09 acceptance).
`pnpm test:integration` is separate and is not part of `pnpm test`. The integration suite runs the
built `dist/`, so the build must precede it. The suite also rejects a `dist/` containing anything
except `index.server.ts` and `paseo-plugin.json`, or an `index.server.ts` older than any `src/**`
file.

Documentation-only changes require no application checks.

Installed Bats helper suites are separate from the plugin test suite. Run them only when their
helper behavior or fixtures change.

## Integration gate

`pnpm test:integration` uses Testcontainers to build a disposable image from Paseo 0.18.2 and nono
0.83.0, add OpenCode 2.3.2 and pack `nolabs-ai/opencode@0.4.2`, and copy the built artifact. It
starts a disposable daemon whose `PASEO_HOME` is `/home/paseo/.paseo` — outside the workspace,
`/tmp`, and every effective pack grant — as the unprivileged `paseo` user with all capabilities
dropped and `no-new-privileges`. Inside the container it runs the plugin commands against that home:

```sh
paseo plugin install /fixtures/plugin --home /home/paseo/.paseo --json
paseo plugin reload nono-paseo --home /home/paseo/.paseo --json
paseo plugin ls --home /home/paseo/.paseo --json
```

The single top-level test requires the exact plugin to be `enabled: true, status: "running"` after
install, reload, and listing. It then observes, against a real OpenCode turn:

- allowed reads and writes in the workspace and `/tmp`, with trusted-driver byte comparisons;
- denial of home and sibling fixtures, including overwrite and symlink attempts, and of new-file
  creation outside the grants;
- a dedicated `opencode serve` descended from `nono` rather than a shared unsandboxed service;
- the generated v2 bridge loaded inside the sandbox with observable `paseo_*` tool registration;
- a bridge asset readable but not overwritable or extendable, and unrelated daemon-home state
  unreadable;
- re-opening an agent with the same identity under nono and denial still in effect;
- a missing official pack failing the covered launch without a replacement server;
- disabling removing profile application and enabling/reloading restoring it;
- clean agent and daemon teardown with no leftover OpenCode, nono, model-server, or daemon process.

The plugin reload/status, real-turn, and lifecycle checks run only against this disposable container
daemon. No separate transport suite or smoke gate on a user's existing daemon exists. On failure the
suite emits bounded container and daemon diagnostics; credentials are not logged.

## Recorded acceptance status

The fresh ordinary-layout run on 2026-12-09 passed `pnpm run typecheck`, 52/52 unit tests,
`pnpm run build`, and 10/10 integration subtests. It ran on Docker Desktop for macOS with Linux
kernel 7.0.14-linuxkit. Native macOS execution is unverified.

[Review round 01
evidence](../plans/2026-12-06-opencode-nono-bootstrap/review-rounds/01/evidence.md) retains both
this passing run and the earlier ordinary-layout failure: the sandboxed server could not import the
generated bridge `package.json` (`EACCES`) even though the plugin reported `running`. That is why
status alone is not accepted as enforcement or bridge proof.

## Package tests

`pnpm test` runs the package unit suite with Node's built-in test runner. The approved task supplies
the exact focused command supported by that runner. Do not assume argument-forwarding syntax, add a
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
