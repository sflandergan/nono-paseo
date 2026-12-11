# Review round 03 evidence

Recorded 2026-12-11 for PR #10 on `feature/opencode-nono-bootstrap`, reviewed from `11c14ee` to
task HEAD `44c7113`. The changed-code list below was taken from `git diff 11c14ee..HEAD` and every
path and line was verified against the final files, not against task reports.

## Verification gate

The controller reran the full gate after Task 04 (commit `9b5e230`) on the committed tree. The
results are controller-supplied; Task 07 is documentation-only and ran no application checks.

| Command | Date | Exit | Result |
|---|---|---|---|
| `pnpm run typecheck` | 2026-12-11 | 0 | Passed |
| `pnpm test` | 2026-12-11 | 0 | `tests 51`, `pass 51`, `fail 0` |
| `pnpm build` | 2026-12-11 | 0 | Passed |
| `pnpm test:integration` | 2026-12-11 | 0 | 1 parent suite and 9 subtests; `tests 10`, `pass 10`, `fail 0` |

The integration run used Docker on macOS to run a disposable Linux container. This is container
verification, not native macOS execution. Within that container the exact plugin reached
`status: "running"` after reload and in the listing, and a real sandboxed OpenCode turn ran. The
missing-pack, plugin-read-only, disable/enable, and teardown steps all passed.

## Task commits

| Task | Commit | Subject |
|---|---|---|
| 01 | `432c4f0` | refactor: name the OpenCode runtime directory by what it is |
| 02 | `5759358` | docs: explain when an opening already carries a launch wrap |
| 03 | `368d782` | refactor: organize the integration suite by domain and name the Paseo plugin |
| 04 | `9b5e230` | refactor: name the missing-pack scenario and keep version pins in the Dockerfile |
| 05 | `ce2bb64` | docs: load the feature index in the roles that use it |
| 06 | `44c7113` | docs: trim README non-goals and align the OpenCode runtime directory term |

## Changed-code audit

Path and line numbers are from the final files. "Moved" means the declaration kept its content but
changed module because the old catch-all module was deleted; "renamed" includes the module rename
where applicable. Deleted declarations are recorded against the file that replaced them.

### Source

| Final declaration | Change | Correction / exception |
|---|---|---|
| `src/runtime-security/profile-application/apply-profile.ts:19` `applyProfile` | Contract comment now names the OpenCode runtime directory and a Paseo home without one; signature unchanged. | Comment updated; no signature or body-shape change. |
| `src/runtime-security/profile-application/directory-path.ts:16` `DirectoryRole` | Union member `"generated OpenCode runtime directory"` became `"OpenCode runtime directory"` at `:20`. | Term aligned; no other member changed. |
| `src/runtime-security/profile-application/nono.ts:14` `BuildNonoLaunchCommandInput` | Property `generatedOpenCodeRuntimeDirectory` became `openCodeRuntimeDirectory` at `:18`. | Identifier and contract comment aligned; type unchanged. |
| `src/runtime-security/profile-application/nono.ts:36` `buildNonoLaunchCommand` | JSDoc now says "OpenCode runtime directory"; signature unchanged. | Comment updated only. |
| `src/runtime-security/profile-application/opencode-runtime-directory.ts:16` `resolveOpenCodeRuntimeDirectory` | Renamed from `resolveGeneratedOpenCodeRuntimeDirectory`; module renamed from `bridge-directory.ts`. | Effect-named export and file; behavior unchanged. |

### Integration support

| Final declaration | Change | Correction / exception |
|---|---|---|
| `test/integration/support/commands.ts:6` `CommandResult` | Moved from deleted `support/types.ts:8`. | Domain owner is the command-execution module. |
| `test/integration/support/container.ts:15` `INTEGRATION_DIR`, `:16` `REPOSITORY_ROOT`, `:17` `FIXTURES_DIR`, `:18` `DIST_DIR` | Moved from deleted `support/constants.ts:4-7`. | Path constants live with the container module that builds and mounts them. |
| `test/integration/support/container.ts:20` `ContainerHandle` | Moved from deleted `support/types.ts:119`. | Container type lives with `startContainer`. |
| `test/integration/support/environment.ts:22` `SetupResult`, `:43` `Environment` | Moved from deleted `support/types.ts:14,124`. | Environment types live with `createEnvironment`. |
| `test/integration/support/environment.ts:54` `createEnvironment` | `verifyToolVersions` call removed; JSDoc no longer claims a version check; signature unchanged. | Version assertions deleted per D1. |
| `test/integration/support/fixture-worktree.ts:3` `FIXTURE_MODEL_PORT`, `:4` `WORKTREE`, `:5` `DENIED_HOME`, `:6` `DENIED_SIBLING`, `:7` `HOME_LINK`, `:8` `TMP_LINK`, `:9` `PROVIDER` | Moved from deleted `support/constants.ts:26-32`. | Fixture names live with fixture naming and paths. |
| `test/integration/support/fixture-worktree.ts:12` `uniqueName` | Renamed and moved from `support/commands.ts:150` `newToken`; one-line contract added at `:11`. | The naming helper left the command module; `randomBytes(6)` behavior is unchanged. |
| `test/integration/support/nono-policy.ts:13` `LaunchGrants` | Moved from deleted `support/types.ts:131`. | Launch-grant type lives with the nono policy assertions. |
| `test/integration/support/nono-policy.ts:23` `logEffectivePackPolicy` | Diagnostic key `generatedRuntimeDirectory` became `runtimeDirectory`; signature unchanged. | Module and term rename only. |
| `test/integration/support/nono-policy.ts:102` `assertLaunchGrants` | Probe type renamed to `PaseoPluginAssetProbe`; `generatedRuntimeDirectory` became `runtimeDirectory`. | Assertions and comparison structure unchanged. |
| `test/integration/support/nono-policy.ts:127` `runNonoProbe`, `:138` `isPathWithin` | Module renamed from `policy.ts`; content unchanged. | Domain-named owner. |
| `test/integration/support/opencode-server-processes.ts:5` `PROCESS_TIMEOUT_MS` | Moved from deleted `support/constants.ts:35`. | Process timeout lives with process inspection. |
| `test/integration/support/opencode-server-processes.ts:7` `ParentProcess`, `:14` `ServerProcess` | Moved from deleted `support/types.ts:52,59`. | Process types live with process inspection. |
| `test/integration/support/opencode-server-processes.ts:31` `inspectServers`, `:78` `findNonoParent`, `:82` `findAgentServer`, `:95` `waitForNoNonoServers`, `:106` `hasNonoProcess` | Module renamed from `processes.ts`; content unchanged. | Domain-named owner. |
| `test/integration/support/container-failure-diagnostics.ts:6` `collectContainerFailureDiagnostics` | Renamed from `support/diagnostics.ts:6` `collectDiagnostics`; module renamed. | Names the lifecycle moment and target. |
| `test/integration/support/paseo-opencode-plugin.ts:17` `OPENCODE_RUNTIME_DIRECTORY` | Renamed from `GENERATED_OPEN_CODE_RUNTIME_DIRECTORY` (`constants.ts:19`). | Term rename; value unchanged. |
| `test/integration/support/paseo-opencode-plugin.ts:18` `PASEO_PLUGIN_PACKAGE` | Renamed from `V2_BRIDGE_PACKAGE` (`constants.ts:33`). | Pattern unchanged. |
| `test/integration/support/paseo-opencode-plugin.ts:25` `REQUIRED_PASEO_TOOLS` | Renamed from `REQUIRED_BRIDGE_TOOLS` (`constants.ts:42`). | Tool-name list unchanged. |
| `test/integration/support/paseo-opencode-plugin.ts:31` `RuntimeDirectoryEntry` | Moved from deleted `support/types.ts:70`. | Runtime-directory type lives with the plugin module. |
| `test/integration/support/paseo-opencode-plugin.ts:38` `OpenCodeRuntimeDirectorySnapshot` | Renamed from `GeneratedRuntimeDirectorySnapshot` (`types.ts:77`). | Term and owner updated. |
| `test/integration/support/paseo-opencode-plugin.ts:44` `PaseoPluginAssetProbe` | Renamed from `GeneratedBridgeAssetProbe` (`types.ts:83`); property `generatedRuntimeDirectory` became `runtimeDirectory`. | Term and owner updated. |
| `test/integration/support/paseo-opencode-plugin.ts:54` `PaseoPluginAccessOutsideSandbox` | Renamed from `UnconfinedBridgeAccess` (`types.ts:93`). | Term and owner updated. |
| `test/integration/support/paseo-opencode-plugin.ts:64` `inspectOpenCodeRuntimeDirectory` | Renamed from `inspectGeneratedRuntimeDirectory` (`generated-runtime.ts:28`). | Effect-named export. |
| `test/integration/support/paseo-opencode-plugin.ts:94` `selectPaseoPluginPackage` | Renamed from `selectGeneratedBridgePackage` (`:58`). | Effect-named export. |
| `test/integration/support/paseo-opencode-plugin.ts:113` `findPaseoPluginUrl` | Renamed from `findGeneratedBridgePluginUrl` (`:77`). | Effect-named export. |
| `test/integration/support/paseo-opencode-plugin.ts:144` `assertPaseoPluginEntry` | Renamed from `assertGeneratedBridgeEntry` (`:108`). | Effect-named export. |
| `test/integration/support/paseo-opencode-plugin.ts:164` `assertPaseoPluginLoaded` | Renamed from `assertGeneratedBridgeLoaded` (`:128`). | Effect-named export. |
| `test/integration/support/paseo-opencode-plugin.ts:192` `createPaseoPluginAssetProbe` | Renamed from `createGeneratedBridgeAssetProbe` (`:156`). | Effect-named export. |
| `test/integration/support/paseo-opencode-plugin.ts:220` `provePaseoPluginAccessOutsideSandbox` | Renamed from `proveUnconfinedGeneratedBridgeAccess` (`:184`). | Effect-named export. |
| `test/integration/support/paseo-opencode-plugin.ts:294` `paseoPluginProbeOutputs` | Renamed from `generatedBridgeProbeOutputs` (`:258`). | Effect-named export; output paths use the `paseo-plugin` token prefix. |
| `test/integration/support/paseo-opencode-plugin.ts:303` `paseoPluginProbeCreatedPath` | Renamed from `generatedBridgeProbeCreatedPath` (`:267`). | Effect-named export. |
| `test/integration/support/paseo-daemon.ts:1` `DAEMON_PORT`, `:2` `PASEO_HOME_VARIABLE`, `:7` `PASEO_HOME`, `:9` `USER_HOME`, `:10` `DAEMON_CONFIG` | Moved from deleted `support/constants.ts:9,10,15,17,20`. | Daemon values live with the daemon module. |
| `test/integration/support/sandboxed-turn.ts:7` `TURN_TIMEOUT_MS` | Moved from deleted `support/constants.ts:34`. | Turn timeout lives with the turn module. |
| `test/integration/support/sandboxed-turn.ts:9` `ToolCallResult` | Moved from deleted `support/types.ts:102`; its doc comment no longer names pinned tool versions. | Turn type lives with the turn module. |
| `test/integration/support/sandboxed-turn.ts:21` `TurnToolNames` | Moved from deleted `support/types.ts:114`. | Turn type lives with the turn module. |
| `test/integration/support/sandboxed-turn.ts:26` `TimelineEntry` | Module-local type derived from `PaseoAgentHandle["timeline"]["refetch"]`; was exported from `types.ts:137`. | `@getpaseo/client` 0.18.2 has no `TimelineEntry` export, so the task's direct import was impossible; see observation (a). |
| `test/integration/support/sandboxed-turn.ts:36` `runScriptedTurn` | Module renamed from `timeline.ts`; body comment de-versioned; signature unchanged. | Effect-named module. |
| `test/integration/support/sandboxed-turn.ts:86` `assertSuccess`, `:93` `assertDeniedRead`, `:106` `assertDeniedWriteDenial`, `:128` `readTurnToolNames` | Module renamed from `timeline.ts`; `readTurnToolNames` doc now says "Paseo OpenCode plugin"; assertions and signatures unchanged. | Effect-named module. |

### Integration scenarios and entrypoint

| Final declaration | Change | Correction / exception |
|---|---|---|
| `test/integration/scenarios/allowed-worktree.ts:16` `scenarioAllowedWorktree` | Body now calls `uniqueName`; signature and assertions unchanged. | Naming helper rename. |
| `test/integration/scenarios/denied-paths.ts:45` `scenarioDeniedPaths` | Body now calls `uniqueName`; `DeniedReadOutputs`, `DeniedNewFileTargets` and `DeniedFixtureSnapshot` are now module-local at `:27,:34,:39`. | Denied-path types live with their scenario. |
| `test/integration/scenarios/disable-enable.ts:38` `scenarioDisableEnable` | Body now calls `uniqueName`; signature and assertions unchanged. | Naming helper rename. |
| `test/integration/scenarios/missing-nono-pack.ts:25` `scenarioMissingNonoPack` | Renamed from `scenarioMissingPack`; file renamed from `missing-pack.ts`. | Maintainer's suggested name. |
| `test/integration/scenarios/missing-nono-pack.ts:65` `readInstalledPackVersion` (file-local) | New helper reads the installed pack version from `nono list --installed --json` before removal. | Replaces the hardcoded `0.4.2` literal. |
| `test/integration/scenarios/missing-nono-pack.ts:123` `createAgentExpectingMissingPackFailure` (file-local) | Renamed from `expectAgentCreationFailure`; still file-local, not exported. | Name states the expected outcome. |
| `test/integration/scenarios/nono-server.ts:13` `scenarioNonoServer` | Imports only; declaration unchanged. | No behavior change. |
| `test/integration/scenarios/paseo-plugin-loads.ts:25` `scenarioPaseoOpenCodePluginLoads` | New export replacing deleted `scenarios/bridge.ts:25` `scenarioGeneratedBridge`; file renamed. | Scenario names the Paseo OpenCode plugin. |
| `test/integration/scenarios/paseo-plugin-read-only.ts:41` `scenarioPaseoOpenCodePluginReadOnly` | Renamed from `scenarioGeneratedBridgeIntegrity`; file renamed from `bridge-integrity.ts`. | Scenario names the Paseo OpenCode plugin. |
| `test/integration/scenarios/reopen.ts:22` `scenarioReopen` | Body now calls `uniqueName`; signature and assertions unchanged. | Naming helper rename. |
| `test/integration/scenarios/teardown.ts:14` `scenarioTeardown` | Imports only; declaration unchanged. | No behavior change. |

### Deleted catch-all declarations

`test/integration/support/types.ts` (17 exports) and `test/integration/support/constants.ts`
(21 exports) are deleted. Every declaration has a final owner, recorded above, except:

| Deleted declaration | Disposition |
|---|---|
| `types.ts:35` `DeniedReadOutputs`, `:42` `DeniedNewFileTargets`, `:47` `DeniedFixtureSnapshot` | Module-local in `scenarios/denied-paths.ts:27,34,39` (no longer exported; only that scenario uses them). |
| `types.ts:137` `TimelineEntry` | Module-local in `support/sandboxed-turn.ts:26`; the SDK does not export the type. |
| `constants.ts:1` `INTEGRATION_DIR` family, `:9` daemon values, `:26` fixture values, `:34` `TURN_TIMEOUT_MS`, `:35` `PROCESS_TIMEOUT_MS` | Moved as recorded in the support table. |
| `constants.ts:19` `GENERATED_OPEN_CODE_RUNTIME_DIRECTORY`, `:33` `V2_BRIDGE_PACKAGE`, `:42` `REQUIRED_BRIDGE_TOOLS` | Renamed in `support/paseo-opencode-plugin.ts:17,18,25`. |
| `commands.ts:150` `newToken` | Renamed/moved to `support/fixture-worktree.ts:12` `uniqueName`. |
| `diagnostics.ts:6` `collectDiagnostics` | Renamed to `support/container-failure-diagnostics.ts:6`. |
| `policy.ts:21,100,125,136` exports | Renamed to `support/nono-policy.ts:23,102,127,138`. |
| `processes.ts:16,63,67,80,91` exports | Renamed to `support/opencode-server-processes.ts:31,78,82,95,106`. |
| `generated-runtime.ts:28,58,77,108,128,156,184,258,267` exports | Renamed to `support/paseo-opencode-plugin.ts:64,94,113,144,164,192,220,294,303`. |
| `timeline.ts:19,70,77,90,111` exports | Renamed to `support/sandboxed-turn.ts:36,86,93,106,128`. |
| `bridge.ts:25` `scenarioGeneratedBridge` | Replaced by `scenarios/paseo-plugin-loads.ts:25` `scenarioPaseoOpenCodePluginLoads`. |
| `bridge-directory.ts:17` `resolveGeneratedOpenCodeRuntimeDirectory` | Renamed to `src/runtime-security/profile-application/opencode-runtime-directory.ts:16`. |

### Function-size audit

Every TypeScript function-like body changed by this round is 40 physical lines or fewer. Counts
below span the whole declaration (signature through closing brace), so they are an upper bound on
the body. The largest changed bodies are:

| Final body | Physical lines |
|---|---|
| `test/integration/scenarios/paseo-plugin-read-only.ts:126` `probePaseoPluginPolicy` | 40 (exactly at the threshold; not over) |
| `test/integration/scenarios/paseo-plugin-read-only.ts:196` `assertPaseoPluginIntegrityResult` | 39 |
| `test/integration/scenarios/missing-nono-pack.ts:25` `scenarioMissingNonoPack` | 39 |
| `test/integration/scenarios/disable-enable.ts:122` `enableAndReloadPlugin` | 35 |
| `test/integration/support/nono-policy.ts:23` `logEffectivePackPolicy` | 33 |
| `test/integration/support/paseo-opencode-plugin.ts:241` `writeUnconfinedPaseoPluginProbe` | 33 |

No decomposition exception is needed. Unchanged bodies in touched files (for example `startContainer`)
are outside the changed-body set.

## Non-blocking observations

(a) `@getpaseo/client` 0.18.2 does not export `TimelineEntry`. Task 03 called for importing it
directly from the package; the integration suite instead derives it as a module-local type at
`test/integration/support/sandboxed-turn.ts:26-28`
(`Awaited<ReturnType<PaseoAgentHandle["timeline"]["refetch"]>>["entries"][number]`). No runtime
behavior changes.

(b) A safe ESM value cycle exists between `test/integration/support/commands.ts` and
`test/integration/support/opencode-server-processes.ts`: `commands.ts` imports `PROCESS_TIMEOUT_MS`,
and `opencode-server-processes.ts` imports `asRecord`, `execInContainer`, and `waitFor` from
`commands.ts`. It was introduced by the task-mandated constant ownership. It is safe because
`PROCESS_TIMEOUT_MS` is read only when `waitFor` is called (default parameter at `commands.ts:140`),
and neither module reads an imported binding during top-level initialization.

(c) Probe and diagnostic literals were renamed from bridge terms to Paseo-plugin terms (for example
the `paseo-plugin` token prefix, `printf paseo-plugin-overwrite`, `printf paseo-plugin-created`,
and the plugin policy/integrity diagnostic labels). Assertions, exit codes, and timeouts are
unchanged: `TURN_TIMEOUT_MS` remains `180_000`, `PROCESS_TIMEOUT_MS` remains `30_000`, and the
probe assertions still require exit codes `0`/`1`, `Permission denied`, and empty denied outputs.

## Final reconciliation

| Requirement | Finding | Disposition | Resolution evidence |
|---|---|---|---|
| N01 | none | Already resolved; answer only | `docs/ARCHITECTURE.md` is 35 lines (ownership, hook boundary, process and trust boundary, source and artifact); round 03 aligned its term at `:14` (`44c7113`). Prior codemap removal predates this round. |
| N02 | none | Already resolved; answer only | `docs/TESTING.md` is 35 lines; no round-03 change was needed. |
| N03 | F1 | Fix | `src/runtime-security/profile-application/apply-profile.ts:14-16,30`; `opencode-runtime-directory.ts:7-16` (`432c4f0`). |
| N04 | F1 | Fix | `src/runtime-security/profile-application/opencode-runtime-directory.ts:1,16` (file renamed from `bridge-directory.ts`) (`432c4f0`). |
| N05 | F1 | Fix | `OPENCODE_RUNTIME_PATH_SEGMENTS` / `resolveOpenCodeRuntimeDirectory` / `openCodeRuntimeDirectory` at `opencode-runtime-directory.ts:5,16,52`; integration constant at `test/integration/support/paseo-opencode-plugin.ts:17` (`432c4f0`, `368d782`). |
| N06 | F7 | Fix | `test/integration/support/fixture-worktree.ts:11-14` `uniqueName` with a one-line contract; all call sites in the allowed-worktree, denied-paths, disable-enable, reopen, Paseo plugin, and Paseo plugin loads modules were updated (`368d782`). |
| N07 | F6 | Fix | `test/integration/scenarios/missing-nono-pack.ts:25`; suite step at `test/integration/profile-application.test.ts:46-47` (`9b5e230`). |
| N08 | F6 | Fix; premise corrected | The anchored helper is file-local, not exported; renamed to `createAgentExpectingMissingPackFailure` at `missing-nono-pack.ts:123` (`9b5e230`). |
| N09 | F2 | Fix | `constants.ts` deleted; owners at `support/container.ts:15-18`, `support/paseo-daemon.ts:1-14`, `support/fixture-worktree.ts:3-14`, `support/paseo-opencode-plugin.ts:17-29`, `support/sandboxed-turn.ts:7`, `support/opencode-server-processes.ts:5` (`368d782`). |
| N10 | F2 | Fix | `support/container-failure-diagnostics.ts:6`; module renamed (`368d782`). |
| N11 | F3 | Fix | `verifyToolVersions` and its call removed from `support/environment.ts:54-74`; Dockerfile is the single pin at `test/integration/Dockerfile:8,10,20,61` (`9b5e230`). |
| N12 | F4 | Fix | Feature-index link removed from `AGENTS.md`; loaded in `docs/agents/brainstorm.md:10`, `bugfix.md:11`, `planner.md:11`, `review-code.md:14` (`ce2bb64`). |
| N13 | F1 | Fix | `support/paseo-opencode-plugin.ts:17-25,64,94,113,144,164,192,220` (file renamed from `generated-runtime.ts`) (`368d782`). |
| N14 | F2 | Fix | `support/nono-policy.ts:13,23,102` (`368d782`). |
| N15 | F2 | Fix | `support/opencode-server-processes.ts:7,14,31,78` (`368d782`). |
| N16 | F2 | Fix | `support/sandboxed-turn.ts:7,36,128` (file renamed from `timeline.ts`) (`368d782`). |
| N17 | F2 | Fix | `types.ts` deleted; owners at `commands.ts:6`, `container.ts:20`, `environment.ts:22,43`, `opencode-server-processes.ts:7,14`, `paseo-opencode-plugin.ts:31-61`, `sandboxed-turn.ts:9,21`, `nono-policy.ts:13`, and module-local `denied-paths.ts:27-42` (`368d782`). |
| N18 | F5 | Fix | `test/runtime-security/profile-application/apply-profile.test.ts:214` matches the suggested name (`5759358`). |
| N19 | F5 | Fix | `apply-profile.test.ts:267` states the opening reasons and purposes (`5759358`). |
| N20 | F5 | Fix | Branch explanation at `src/runtime-security/profile-application/apply-profile.ts:36-37`; test comment and name at `apply-profile.test.ts:442-445` (`5759358`). |
| T02 | F5 | Fix | Same `wrap` explanation at `apply-profile.ts:36-37`; SDK contract cited in the test at `apply-profile.test.ts:442-444` (`5759358`). |
| T30 | F1 | Fix | `apply-profile.test.ts:239-261` now says `--read`/`openCodeRuntimeDirectory`; source doc at `apply-profile.ts:14-15` (`432c4f0`). |
| T32 | F5 | Fix | `apply-profile.ts:36-37`; tests at `apply-profile.test.ts:445,467` (`5759358`). |
| T33 | F1 | Fix | `src/runtime-security/profile-application/opencode-runtime-directory.ts:7-16`; no `bridge` term remains (`432c4f0`). |
| T41 | F8 | Fix | `README.md:15-21` (refusal sentence), `:74-77` (positive grant description), `:91-94` (invalid paths); security disclosures retained at `:79-82` (`44c7113`). |
