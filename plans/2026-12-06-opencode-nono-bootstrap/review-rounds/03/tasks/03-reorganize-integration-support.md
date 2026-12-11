# Task 03: Reorganize integration support by domain

**Objective:** Replace the kind-based `types.ts` and `constants.ts` with declarations owned by their
domain modules, give the generic support modules domain names, and remove `bridge`/`generated` from
the integration suite.

**Findings / requirement IDs:** F1 (integration part), F2, F7; N06, N09, N10, N13, N14, N15, N16,
N17. Decision D2.

**Dependencies:** Task 01 (shared terms).

## Files

All under `test/integration/`:

- `profile-application.test.ts`, `fixtures/*` (comments only), `support/*.ts`, `scenarios/*.ts`

Do not modify `src/**`, unit tests, `docs/**`, `README.md`, `AGENTS.md`, `plans/**`, or any
version value (Task 04 owns versions).

## Target structure

No module named `types`, `constants`, `utils`, `helpers` or similar. Each declaration lives where its
concern is owned. Use `import type` for type-only imports so module cycles stay erased.

| Current | New | Notes |
|---|---|---|
| `support/types.ts` | deleted | types move to owners below |
| `support/constants.ts` | deleted | constants move to owners below |
| `support/policy.ts` | `support/nono-policy.ts` | owns `LaunchGrants` and nono pack/launch checks |
| `support/processes.ts` | `support/opencode-server-processes.ts` | owns `ParentProcess`, `ServerProcess` |
| `support/timeline.ts` | `support/sandboxed-turn.ts` | owns `ToolCallResult`, `TurnToolNames`; import `TimelineEntry` from `@getpaseo/client` directly |
| `support/diagnostics.ts` | `support/container-failure-diagnostics.ts` | `collectDiagnostics` → `collectContainerFailureDiagnostics` |
| `support/generated-runtime.ts` | `support/paseo-opencode-plugin.ts` | see renames below |
| `scenarios/bridge.ts` | `scenarios/paseo-plugin-loads.ts` | `scenarioGeneratedBridge` → `scenarioPaseoOpenCodePluginLoads` |
| `scenarios/bridge-integrity.ts` | `scenarios/paseo-plugin-read-only.ts` | `scenarioGeneratedBridgeIntegrity` → `scenarioPaseoOpenCodePluginReadOnly` |

Type owners: `CommandResult` → `commands.ts`; `ContainerHandle` → `container.ts`; `Environment` and
`SetupResult` → `environment.ts`; `DeniedReadOutputs`, `DeniedNewFileTargets`,
`DeniedFixtureSnapshot` → `scenarios/denied-paths.ts`; the runtime-directory and plugin-probe types
→ `paseo-opencode-plugin.ts`.

Constant owners (suggested; place each where its concern lives, and let no new module become a
catch-all): repository, fixture and `dist` paths → the module that builds or mounts them
(`container.ts`); `DAEMON_PORT`, `DAEMON_CONFIG`, `PASEO_HOME_VARIABLE`, `PASEO_HOME`, `USER_HOME`
→ a Paseo-daemon module (for example `paseo-daemon.ts`); `FIXTURE_MODEL_PORT`, `WORKTREE`,
`DENIED_HOME`, `DENIED_SIBLING`, `HOME_LINK`, `TMP_LINK`, `PROVIDER` → the fixture module that owns
them (`environment.ts` or a `fixture-worktree.ts` you create); plugin package pattern and required
tool names → `paseo-opencode-plugin.ts`; `TURN_TIMEOUT_MS` → `sandboxed-turn.ts`;
`PROCESS_TIMEOUT_MS` → `opencode-server-processes.ts`.

Renames inside the Paseo OpenCode plugin module (drop "generated" and "bridge"):
`inspectGeneratedRuntimeDirectory` → `inspectOpenCodeRuntimeDirectory`;
`selectGeneratedBridgePackage` → `selectPaseoPluginPackage`;
`findGeneratedBridgePluginUrl` → `findPaseoPluginUrl`; `assertGeneratedBridgeEntry` →
`assertPaseoPluginEntry`; `assertGeneratedBridgeLoaded` → `assertPaseoPluginLoaded`;
`createGeneratedBridgeAssetProbe` → `createPaseoPluginAssetProbe`;
`proveUnconfinedGeneratedBridgeAccess` → `provePaseoPluginAccessOutsideSandbox`;
`generatedBridgeProbeOutputs`/`generatedBridgeProbeCreatedPath` →
`paseoPluginProbeOutputs`/`paseoPluginProbeCreatedPath`; `V2_BRIDGE_PACKAGE` →
`PASEO_PLUGIN_PACKAGE`; `REQUIRED_BRIDGE_TOOLS` → `REQUIRED_PASEO_TOOLS`;
`GENERATED_OPEN_CODE_RUNTIME_DIRECTORY` → `OPENCODE_RUNTIME_DIRECTORY`; types
`GeneratedRuntimeDirectorySnapshot` → `OpenCodeRuntimeDirectorySnapshot`,
`GeneratedBridgeAssetProbe` → `PaseoPluginAssetProbe`, `UnconfinedBridgeAccess` →
`PaseoPluginAccessOutsideSandbox`. Update the two `runStep` titles in
`profile-application.test.ts:41-44` to "the Paseo OpenCode plugin loads inside the sandbox" and
"the Paseo OpenCode plugin asset is readable but not writable", and the comments in
`fixtures/inspect-runtime-directory.mjs:2`, `fixtures/model-server.mjs:10`,
`support/environment.ts:18,38-39`, and `sandboxed-turn.ts` (old `timeline.ts:109`).

`newToken` (`support/commands.ts:150`, 8 call sites): rename to `uniqueName(prefix)`, add a one-line
JSDoc ("Returns `prefix` plus a random suffix so concurrent fixtures never collide"), and move it out
of `commands.ts` into the module that owns fixture naming (for example `fixture-worktree.ts`).

## Steps

- [ ] Read every file in `test/integration/` in full and list the current importers of each symbol.
- [ ] `git mv` each file in the table; create new owner modules as needed; move each type and
  constant; update every import. Delete `types.ts` and `constants.ts` with `git rm`.
- [ ] Apply the renames; keep every assertion, probe and timeout value unchanged. This is a
  structural change only: no behavior or number may change.
- [ ] Run `grep -rn -i "bridge\|generated" test/integration` and resolve every hit; a hit about
  `dist/` being build output is acceptable.
- [ ] Confirm no remaining module named `types`, `constants`, `utils` or `helpers` exists under
  `test/integration/`, and that no module is imported by more than the concern justifies.
- [ ] Inspect the complete final contents of every moved or renamed file (not just the diff).
  Enumerate each changed exported declaration with path and line, and confirm no function-like body
  exceeds 40 physical lines (retain none without a concrete exception). Report the enumeration to
  the controller for the round audit.

## Verification

1. `pnpm run typecheck` — exit 0.
2. `pnpm test` — all pass; the count is unchanged.
3. `pnpm build`, then `pnpm test:integration` — exit 0; record the parent and subtest counts
   (10 subtests passed before this task). If Docker is unavailable, report the exact command and
   exit code as unavailable; do not claim success.

## Commit

```text
refactor: organize the integration suite by domain and name the Paseo plugin
```
