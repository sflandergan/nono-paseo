# Architecture

## Design and implementation status

nono-paseo is a server-only Paseo plugin in the provisional
[Runtime Security](contexts/runtime-security/CONTEXT.md) context. Its implemented capability is
profile application for Paseo's built-in OpenCode provider: the plugin answers the
`agent.open.before` hook and supplies the nono launch prefix that Paseo starts instead of launching
`opencode serve` directly.

Three authorities retain distinct responsibilities:

| Owner | Responsibility |
|---|---|
| Paseo | Workspaces and agent identity, provider selection, the hook, the dedicated OpenCode server, session and process lifecycle, plugin enable/disable |
| nono | The official `nolabs-ai/opencode` profile, capability resolution, pack preparation, OS enforcement |
| nono-paseo | Selecting OpenCode openings, supplying the workspace scope and generated bridge path, checking installed prerequisites, refusing inconsistent launches, surfacing errors |

The OpenCode-only capability is implemented and verified against Paseo 0.18.2, OpenCode 2.3.2,
nono 0.83.0, and pack `nolabs-ai/opencode@0.4.2` in a disposable unprivileged Linux container.
Native macOS execution is not verified. Codex and Claude Code support, profile management, private
per-agent temporary storage, narrower policy, host-tool containment, and credential protection are
future feature areas rather than parts of this implementation.

## Runtime Security context

The Runtime Security context owns the vocabulary shared by profile application and future resource
and credential controls: agent, workspace, workspace directory, harness, sandbox, profile, profile
application, profile management, and credential protection. Profile application is the only
capability implemented there. A plugin, feature area, or distributable package is not automatically
a bounded context; additional contexts are considered with the features that need them, especially
credential protection. The context document is a glossary, not a specification.

## Components

- `src/index.server.ts` — the host-required server entrypoint. It creates one server contribution
  that registers the `agent.open.before` hook and returns the registration cleanup, so disabling the
  plugin removes its contribution.
- `src/runtime-security/profile-application/apply-profile.ts` — `applyProfile` is the hook
  operation. It gates on the `opencode` provider, resolves the workspace and requested directories,
  obtains the bridge directory, builds the launch command, refuses a conflicting existing `wrap`,
  and returns the request with the launch prefix attached.
- `directory-path.ts` — defines `DirectoryPath`, a string branded as an existing absolute directory
  validated at construction, plus the `resolveDirectoryPath` constructor and the containment check.
  Validation records that moment only; nono and the OS still enforce access.
- `scope.ts` — `resolveWorkspaceScope` selects the attached workspace directory or the standalone
  agent's requested directory and rejects a requested directory outside the workspace.
- `bridge-directory.ts` — `resolveOpenCodeBridgeDirectory` resolves the generated bridge beneath the
  trusted daemon home and refuses missing, relative, or redirected paths.
- `nono.ts` — `buildNonoLaunchCommand` discovers nono on the daemon `PATH`, checks the installed
  profile with `nono profile show nolabs-ai/opencode --json`, and constructs the argument array.
- `scripts/build.mjs` — bundles `src/index.server.ts` into `dist/index.server.ts` with esbuild and
  copies `paseo-plugin.json`; `dist/` is the generated installable artifact.
- `test/runtime-security/profile-application/` — unit tests for each module;
  `test/integration/` — the disposable Docker acceptance suite.

## Launch flow

1. Paseo opens an agent and calls the registered `agent.open.before` hook with the session open
   request and plugin context.
2. `applyProfile` returns requests for other providers unchanged.
3. For `opencode`, the plugin refreshes the attached workspace through
   `context.paseo.workspaces.ref(workspaceId).refresh()` and reads the descriptor's
   `workspaceDirectory`. That directory and the request's working directory are canonicalized
   through `resolveDirectoryPath`. `resolveWorkspaceScope` uses the workspace directory for local
   and worktree workspaces, uses the requested directory for an agent with no workspace, and throws
   when a requested directory falls outside its workspace.
4. `resolveOpenCodeBridgeDirectory` reads `PASEO_HOME` from the plugin process, requires a nonempty
   absolute existing directory (a symlinked home is accepted), canonicalizes
   `<home>/runtime/opencode`, and requires the result to equal the fixed joined path. Paseo creates
   that directory during provider initialization; the v2 digest package can appear after this hook
   and before the spawn.
5. `buildNonoLaunchCommand` resolves the nono executable on `PATH` to an absolute path, confirms the
   official profile resolves, and returns
   `<nono> run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT --allow /tmp --read BRIDGE --`
   as one literal argument per array element.
6. If the request already contains an identical `wrap`, the plugin leaves it in place; a different
   existing wrap is refused with a corrective error. Otherwise the launch prefix is attached and
   every unrelated request field passes through.
7. Paseo appends its own `opencode serve --hostname 127.0.0.1 --port 0` command and arguments and
   starts nono. nono resolves the pack, runs its preparation hooks, establishes the sandbox, and
   starts the dedicated server inside it. Paseo drives the OpenCode session and remains responsible
   for cancellation, close, and cleanup; the plugin has no client runtime and no additional
   transport.

## Enforcement boundary

The effective policy is the official pack's resolved policy plus the plugin's explicit grants:
recursive read/write for the workspace scope and `/tmp`, and read for the generated bridge
directory. The bridge grant is one directory (`<PASEO_HOME>/runtime/opencode`), not a digest file
and not the daemon home; it covers newly materialized versions and atomic replacement as well as
older bundles. No whole-home, whole-`runtime`, or `opencode-home` grant is added.

`--read` is additive. It does not downgrade workspace, `/tmp`, or inherited pack write access, so
bridge write denial holds only when the bridge lies outside every write-capable grant. The accepted
fixture places it outside all of them and verifies read success, overwrite denial, creation denial,
and denial of an unrelated sentinel in the daemon home. Per-agent temporary isolation is not
provided: `/tmp` and the pack's temporary paths are shared.

The plugin itself is trusted, unsandboxed code on the daemon host. The sandbox covers the OpenCode
server process and its descendants. Paseo-native host tools, plugin-defined host operations, remote
services, provider probes, catalog discovery, and other Paseo orchestration can execute outside the
sandbox, so the design is not whole-workspace containment. Credentials reachable through the
workspace, `/tmp`, inherited pack grants, or environment remain visible; credential protection is a
future feature.

## Source and installable artifact

Source lives in `src/` with matching tests under `test/`. `dist/` is generated by `pnpm run build`,
is not the source of truth, and contains only `index.server.ts` (bundled from the real entrypoint)
and `paseo-plugin.json` (the copied manifest). The build externalizes host-provided
`@getpaseo/*` modules. Integration tests copy that artifact into the disposable container and
install it as `nono-paseo`, so packaging mistakes are exercised. Tests, fixtures, Docker tooling,
and development dependencies are not part of the artifact.

## Failure and lifecycle behavior

While the plugin is running, a missing nono executable, missing or unusable pack, invalid
workspace/daemon-home/bridge path, redirected generated subtree, conflicting launch arguments, or
sandbox startup failure prevents the covered launch. Errors name the failed operation or path and
give a corrective action; the plugin never widens access, installs software, switches providers, or
retries unsandboxed.

Paseo owns enable/disable and reopening. Enabling affects agents opened afterwards; disabling
removes the hook without uninstalling the plugin or its prerequisites and does not resandbox an
already-running process. An absent, disabled, or failed-to-load plugin has no enforcement hook, and
a `running` status by itself proves neither prerequisites nor enforcement.

## Verification status

The repository gate is `pnpm run typecheck`, `pnpm test`, `pnpm run build`, and
`pnpm test:integration`. The fresh ordinary-layout acceptance on 2026-12-09 passed all four in a
Docker Desktop for macOS Linux container; an earlier run of the same layout failed on the generated
bridge package import before the read grant. Native macOS execution is not verified. See
[Testing and Verification](TESTING.md) and [review round 01
evidence](../plans/2026-12-06-opencode-nono-bootstrap/review-rounds/01/evidence.md).
