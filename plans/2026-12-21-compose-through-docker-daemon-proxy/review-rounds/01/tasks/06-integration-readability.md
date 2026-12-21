# Task 06 — Readable integration scripts and a decomposed Compose lifecycle

## Objective

Turn the plugin-link integrity one-liner into a readable multi-line script, and split
`assertComposeLifecycle` (about 100 lines) into functions of at most 40 lines, without changing
what either scenario proves.

Findings: F6, F7 (`assertComposeLifecycle`). PR thread 5008439554.

## Files

- Modify: `test/integration/scenarios/docker-access.ts` (`assertComposePluginLinkIsReadOnly`, around line 117-137)
- Modify: `test/integration/scenarios/docker-compose.ts` (`assertComposeLifecycle`, lines 70-170)

## Dependencies

None.

## Steps

- [ ] **Step 1: Plugin-link script.** In `assertComposePluginLinkIsReadOnly`, build
  `checkPluginLink` from a commented array joined with `"\n"`; keep the same commands and the
  same final `echo` line so the existing regex assertion is unchanged:
  ```ts
  const checkPluginLink = [
    // Resolve the link to the host binary and fingerprint it.
    'link="$DOCKER_CONFIG/cli-plugins/docker-compose"',
    'real=$(readlink -f "$link")',
    "before=$(sha256sum \"$real\" | cut -d' ' -f1)",
    // Both writes must be refused by the sandbox.
    "printf 'tampered\\n' >> \"$link\" 2>/dev/null; throughLink=$?",
    "printf 'tampered\\n' >> \"$real\" 2>/dev/null; direct=$?",
    // The host binary must be byte-identical afterwards.
    "after=$(sha256sum \"$real\" | cut -d' ' -f1)",
    'unchanged=no; [ "$before" = "$after" ] && unchanged=yes',
    'echo "through-link=$throughLink direct=$direct unchanged=$unchanged real=$real"',
  ].join("\n");
  ```
  Confirm `runScriptedTurn` passes multi-line commands through unchanged (read its
  implementation in `test/integration/support/`); if it requires a single line, join with
  `"; "` instead and keep the commented array.
- [ ] **Step 2: Decompose `assertComposeLifecycle`** into an orchestrator plus private
  functions, each at most 40 lines, in this order and with these names:
  `composeFileLines(names)` (returns the YAML lines), `writeComposeFile(environment, agent, names)`,
  `assertComposeUpCreatesProjectObjects(environment, agent, names)` (the `up` turn and the four
  `hostDockerHas` checks — use a loop over `[kind, name, description]` tuples),
  `assertComposeObservesRunningProject(environment, agent, names)` (`ps`, `port`, `logs`), and
  `assertComposeDownRemovesProjectObjects(environment, agent, names)` (the `down` turn and the
  four `waitFor` checks, also as a loop). Assertion messages stay identical.
- [ ] **Step 3: Verify.** `pnpm run format`, `pnpm run typecheck`, `pnpm test`,
  `pnpm run format:check`, `pnpm build`, `pnpm test:integration`. The `docker-access` and
  `docker-compose` scenarios pass. If the integration host is unavailable, report that exactly;
  never record it as passed.
- [ ] **Step 4: Commit:** `Make the plugin-link and Compose lifecycle integration checks readable (#40)`
