# Review round 02 — Task 02 evidence

Date: 2026-12-09.

Scope: full modular refactor of the integration suite, fixture/program documentation, deduplication,
and the verified correctness-gap fixes. The source and unit tests accepted as Task 01 (`0623f08`)
were not edited.

The earlier blocked ordinary-layout run remains recorded, unedited, in
[review round 01 evidence](../01/evidence.md). This round's evidence is the fresh result below; it
does not rewrite that history.

## Environment and inputs

| Input | Value |
|---|---|
| Current commit | `0623f08910a3bb0ec75d3b2ba8e6114600bcbbc8` (`0623f08`, "refactor: rename Paseo home terms and harden unit tests") on `feature/opencode-nono-bootstrap` |
| Host | macOS `27.2.1`, Docker Desktop server `29.9.3`, Linux kernel `7.0.14-linuxkit` |
| Node / pnpm | `v26.13.1` / `12.26.0` |
| Disposable test image | `localhost/eafcfc1ccd76:56969f60835f`, ID `sha256:515a16f35e9fb75228295840de65312fe4a155094e92e26abc3a37f889295e37`, built 2026-12-09 23:17:22 CET |
| Paseo base image | `ghcr.io/getpaseo/paseo:0.18.2@sha256:7cdb7a514f5b6036e0a2bab64caa8e114d303469286c68b3ea1ca4eb5ccf8348` |
| nono image | `ghcr.io/nolabs-ai/nono:0.83.0@sha256:e5d5b91dc7a7ade7d413b72cb3d93d69d8a2f0d19610d339895343b3663b510d` |
| Pinned tools | Paseo `0.18.2`, OpenCode `v2.3.2`, nono `0.83.0`, pack `nolabs-ai/opencode@0.4.2` |
| Built artifact | `dist/index.server.ts` sha256 `85017eb5d7f41a5825f062de16de332c42dbb19213acb93bfa43a7434215de4d`; `dist/paseo-plugin.json` sha256 `cc1ebbda38b993133f36d91bb2ed23145b7b88a4fe0ba8fb492d29e85b0507d4`; built 2026-12-09 23:16:50 CET immediately before integration |

The suite's `verifyToolVersions` step asserted OpenCode `v2.3.2`, nono `0.83.0`, Paseo `0.18.2`,
and pack `0.4.2` inside the disposable container. The suite's artifact check also rejected stale or
extra `dist/` content. All passed.

This is Docker-on-macOS container verification, not native macOS verification. The container ran as
the unprivileged `paseo` user with all capabilities dropped and `no-new-privileges`. The image now
defaults to `USER paseo`, and the suite still passed with its explicit `.withUser("paseo")`.

## Command results

| Command | Exit | Result |
|---|---:|---|
| `pnpm run typecheck` | 0 | `tsc --noEmit -p tsconfig.json`; no TypeScript errors |
| `pnpm test` | 0 | 51 tests, 51 pass, 0 fail, 0 skipped, 1.62 s |
| `pnpm run build` | 0 | rebuilt `dist/index.server.ts` and `dist/paseo-plugin.json` immediately before integration |
| `pnpm test:integration` | 0 | 10 tests, 10 pass, 0 fail, 0 skipped, 48.31 s |

No enforcement check was skipped. The integration suite is the disposable-daemon gate; it ran the
plugin CLI, a real sandboxed OpenCode turn, bridge probes, reopen, missing-pack, disable/re-enable,
and teardown against that daemon only.

## Plugin lifecycle inside the disposable daemon

The suite ran, against `--home /home/paseo/.paseo`, exit 0 each:

```sh
paseo plugin install /fixtures/plugin --home /home/paseo/.paseo --json
paseo plugin reload nono-paseo --home /home/paseo/.paseo --json
paseo plugin ls --home /home/paseo/.paseo --json
```

`reload` and `ls` both reported the exact plugin as:

```json
{"id":"nono-paseo","enabled":true,"status":"running"}
```

The install result also reported `running`, but install-time status is not the acceptance check:
status is asserted after reload and listing. This task does not edit `docs/TESTING.md`; the
documentation task owns removing the guide's install-time-status claim.

## Real sandboxed turn observations

- Allowed workspace copy: shell exit 0; trusted driver read matching bytes.
- Denied reads (home fixture, sibling fixture, workspace symlink): shell exit 1 each with
  `Permission denied`; trusted-driver result files were empty; fixture bytes were unchanged.
- Denied creation and modification (two new paths, two existing fixtures, symlink target): shell
  exit 1 each with `Permission denied`; new paths absent; fixture snapshots unchanged.
- Allowed `/tmp` copy: shell exit 0; trusted-driver bytes matched.
- Dedicated server: PID 426, executable `/home/paseo/.opencode/bin/opencode`, agent
  `f0830800-2fa0-4b1c-b7ac-ec79fa8d78fc`, nono parent PID 421. Captured launch:
  `/usr/bin/nono run --silent --profile nolabs-ai/opencode --workdir /work/worktrees/agent --allow /work/worktrees/agent --allow /tmp --read /home/paseo/.paseo/runtime/opencode -- opencode serve --hostname 127.0.0.1 --port 0`
- Generated runtime directory: `/home/paseo/.paseo/runtime/opencode`; v1
  `paseo-e15cf6e...mjs` (548508 bytes) and v2
  `paseo-v2-3ef9ff.../` containing `package.json`, `server.js`, `state.mjs`.
- Bridge load assertion: OpenCode logged
  `msg="loading plugin" ... entrypoint=file:///home/paseo/.paseo/runtime/opencode/paseo-v2-3ef9ff.../server.js`
  inside the sandbox.
- Current-turn tool registration: token `bridge-tools-1ed81bc57b49`, 2 requests, 43 `paseo_*`
  tools; the required `paseo_create_agent`, `paseo_send_agent_prompt`, and
  `paseo_create_terminal` were present. The assertion reads only requests carrying that turn
  token, not any earlier request.
- Policy probes: pack filesystem and the four expanded home-related groups contain no path equal to,
  containing, or beneath `/home/paseo/.paseo`. With `--read /home/paseo/.paseo/runtime/opencode` the
  trusted-driver read exited 0 and matched the asset sha256
  `0d8990c832027c54f068275c2dac9a1e11104014ccef3f38cdd5a81bca818447`; without `--read` it exited 1
  with `Permission denied` and 0 stdout bytes.
- Bridge integrity turn: asset copy exit 0 and byte-equal; overwrite and create-beside exit 1 with
  `Permission denied`; asset sha256 unchanged; sentinel read exit 1, 0 output bytes, sentinel sha256
  unchanged.
- Reopen: same agent ID and session ID `ses_da31df5b0ffemcz4VPPQphc8Ji`; server PID changed
  426 -> 1162; reopened server still had a nono ancestor; a denied read stayed denied.
- Missing pack: `nono remove nolabs-ai/opencode` succeeded; the next covered create failed with the
  expected profile-unavailable message; server PIDs before/after were both `[376]`; no
  `missing-pack` marker and no `nono run` process; the pack was restored.
- Disable/re-enable: disable returned `status: "disabled", enabled: false`; the disabled turn read
  the denied home fixture successfully and had no nono ancestor; enable/reload/list returned the
  exact plugin `enabled: true, status: "running"`; the re-enabled turn was denied and had a nono
  ancestor.
- Teardown: after `paseo daemon stop --home /home/paseo/.paseo`, no `opencode serve`, `nono run`,
  `model-server.mjs`, or daemon process remained.

## Verified gaps closed

| Gap | Closure |
|---|---|
| 1,722-line monolith | Split into `profile-application.test.ts` (73-line orchestrator), `support/` shared setup/helpers, and one module per scenario under `scenarios/`. |
| Fixture/program documentation | Top-of-file JSDoc on `model-server.mjs` and `setup.mjs`; the two former inline `String.raw` programs became documented `fixtures/inspect-servers.mjs` and `fixtures/inspect-runtime-directory.mjs`. |
| Unclear model-server names | `decodePlan` -> `decodeScriptedTurnPlan`; `completionFor` -> `scriptedCompletion`; both documented with inputs, behavior, and output shape. |
| Dead `tool-results.jsonl` | Removed the file constant, writer, and call; only `requests.jsonl` remains. |
| Unscoped bridge tool assertion | Model server now logs the decoded turn token beside each request's tool names; the test runs a dedicated turn and requires named `paseo_*` tools from that token's requests. |
| Diagnostic-only bridge load | `logBridgeLoad` became `assertGeneratedBridgeLoaded`, which requires an OpenCode `loading plugin` line naming the configured generated bridge path. |
| Substring policy checks | Parsed JSON path containment now rejects grants equal to, containing, or beneath the Paseo home (for example `/home/paseo`), for the pack filesystem and every expanded home-related group. Trusted-driver probes remain the stronger enforcement evidence. |
| Disable/enable server race | The scenario waits for archived enabled servers to release nono before the disabled turn, using the same wait helper as missing-pack and teardown. |
| Two exit-code sources | `ToolCallResult` carries one `exitCode` sourced from `metadata.exit`; `detail.exitCode` collection was removed, with a comment naming the pinned producer shape. |
| Docker image ended as root | Final Dockerfile stage is `USER paseo`; the suite still passed with `.withUser("paseo")`. |
| Duplicated nono predicate | The fixture reports raw parents only; one TypeScript `isNonoParent` predicate derives ancestry and is reused by waits. |
| Duplicated disable/re-enable turns | One shared `runPluginStateTurn` helper parameterizes the expected denial/ancestry outcome. |

## Changed-code audit

No changed TypeScript function-like body exceeds 40 physical lines (checked from the final diff with
a brace-span scan; no exceptions retained).

Changed exported TypeScript declarations:

- `test/integration/support/constants.ts:4-42` — `INTEGRATION_DIR`, `REPOSITORY_ROOT`,
  `FIXTURES_DIR`, `DIST_DIR`, `DAEMON_PORT`, `PASEO_HOME_VARIABLE`, `PASEO_HOME`, `USER_HOME`,
  `GENERATED_OPEN_CODE_RUNTIME_DIRECTORY`, `DAEMON_CONFIG`, `FIXTURE_MODEL_PORT`, `WORKTREE`,
  `DENIED_HOME`, `DENIED_SIBLING`, `HOME_LINK`, `TMP_LINK`, `PROVIDER`, `V2_BRIDGE_PACKAGE`,
  `TURN_TIMEOUT_MS`, `PROCESS_TIMEOUT_MS`, `REQUIRED_BRIDGE_TOOLS`. Extracted from the monolith;
  D2 terms used for the Paseo home, generated runtime directory, and read-only grant paths.
- `test/integration/support/types.ts:8-137` — `CommandResult`, `SetupResult`, `DeniedReadOutputs`,
  `DeniedNewFileTargets`, `DeniedFixtureSnapshot`, `ParentProcess`, `ServerProcess`,
  `RuntimeDirectoryEntry`, `GeneratedRuntimeDirectorySnapshot`, `GeneratedBridgeAssetProbe`,
  `UnconfinedBridgeAccess`, `ToolCallResult`, `TurnToolNames`, `ContainerHandle`, `Environment`,
  `LaunchGrants`, `TimelineEntry`. Extracted or renamed; `ToolCallResult` now documents the single
  producer exit-code field.
- `test/integration/support/commands.ts:21-166` — `execInContainer`, `readContainerFile`,
  `writeContainerFile`, `containerPathExists`, `removeContainerPath`,
  `removeContainerPathQuietly`, `removeContainerPathsQuietly`, `stopModelServer`,
  `stopModelServerQuietly`, `withTimeout`, `waitFor`, `newToken`, `sha256`, `escapeRegExp`,
  `asRecord`, `runQuietly`. Moved trusted-driver and async helpers.
- `test/integration/support/container.ts:24` — `startContainer`. Image/container setup moved;
  documented that the explicit user mirrors the image default.
- `test/integration/support/environment.ts:30` — `createEnvironment`. Toolchain, fixture, model,
  install, client, and workspace setup moved.
- `test/integration/support/agents.ts:7-34` — `createAgent`, `archiveAgent`, `archiveAllAgents`.
  Extracted agent lifecycle helpers.
- `test/integration/support/processes.ts:16-91` — `inspectServers`, `findNonoParent`,
  `findAgentServer`, `waitForNoNonoServers`, `hasNonoProcess`. Single nono predicate and shared
  wait.
- `test/integration/support/policy.ts:21-136` — `logEffectivePackPolicy`, `assertLaunchGrants`,
  `runNonoProbe`, `isPathWithin`. Parsed JSON containment and read-only launch-grant assertions.
- `test/integration/support/generated-runtime.ts:28-267` — `inspectGeneratedRuntimeDirectory`,
  `selectGeneratedBridgePackage`, `findGeneratedBridgePluginUrl`, `assertGeneratedBridgeEntry`,
  `assertGeneratedBridgeLoaded`, `createGeneratedBridgeAssetProbe`,
  `proveUnconfinedGeneratedBridgeAccess`, `generatedBridgeProbeOutputs`,
  `generatedBridgeProbeCreatedPath`. Runtime-directory and bridge-intersection helpers moved and
  renamed; load assertion documented.
- `test/integration/support/timeline.ts:19-111` — `runScriptedTurn`, `assertSuccess`,
  `assertDeniedRead`, `assertDeniedWriteDenial`, `readTurnToolNames`. Turn and result helpers moved;
  turn-scoped tool-name reader added.
- `test/integration/support/diagnostics.ts:6` — `collectDiagnostics`. Failure diagnostics moved.
- `test/integration/scenarios/allowed-worktree.ts:17` — `scenarioAllowedWorktree`.
- `test/integration/scenarios/denied-paths.ts:33` — `scenarioDeniedPaths`.
- `test/integration/scenarios/nono-server.ts:13` — `scenarioNonoServer`.
- `test/integration/scenarios/bridge.ts:25` — `scenarioGeneratedBridge`.
- `test/integration/scenarios/bridge-integrity.ts:43` — `scenarioGeneratedBridgeIntegrity`.
- `test/integration/scenarios/reopen.ts:22` — `scenarioReopen`.
- `test/integration/scenarios/missing-pack.ts:24` — `scenarioMissingPack`.
- `test/integration/scenarios/disable-enable.ts:38` — `scenarioDisableEnable`.
- `test/integration/scenarios/teardown.ts:17` — `scenarioTeardown`.

All of these are new, focused test-support modules or scenario entry points extracted from the
monolith. Contracts requiring explanation have JSDoc; pure constants and type extractions are
self-describing.

## Limitations

- Docker-on-macOS container verification only; native macOS execution remains unverified.
- The nono parent's `exe` was not resolvable from `/proc` in this run (`nonoExe: null`); the same
  pinned process was still identified as nono by `comm` and the captured command, and the launch
  vector assertion passed. This is an existing `/proc` observation, not a skipped check.
- The read-only launch grant is additive. This fixture keeps the generated runtime directory outside
  the workspace, `/tmp`, and every effective pack grant, so this run proves read success and
  write/creation denial there; it does not promise write denial where a user's daemon home overlaps
  a write grant.
