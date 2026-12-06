# First nono-governed OpenCode plugin

Status: Approved for publication on 2026-12-06. Implementation has not started.
This is a specification, not an implementation plan.

## Goal

Deliver the first usable nono-paseo plugin: when enabled, it launches Paseo's built-in OpenCode
agents through nono's official OpenCode pack. Include automated Docker integration tests that
exercise the actual installed plugin, Paseo daemon, nono, and OpenCode.

The initial filesystem policy is the official pack's effective policy, plus explicit read/write
access to the workspace directory and all of `/tmp`. It is not a claim that those are the only
accessible paths. The upstream pack includes runtime, configuration, state, cache, toolchain,
and platform grants.

## Non-goals

- Codex and Claude Code support.
- Per-project settings, profile selection, profile editing, or a policy-management UI.
- A plugin-owned replacement for the official pack's filesystem or network policy.
- Private per-agent temporary storage or isolation of OpenCode's shared state.
- Credential protection: v1 does not keep real credentials out of the sandbox.
- Containment of the entire Paseo workspace, trusted daemon, or its host-executed tools.
- Automatically granting external Git-worktree metadata, dependency stores, or other paths
  when project commands fail.
- Automatic installation or updates of nono, OpenCode, or nono packs.
- Linux VM fallback infrastructure, a broad platform test matrix, npm publication, or
  submission to the Paseo registry.

## UI Design

ui-design: not-required

This feature adds backend launch integration and uses Paseo's existing plugin enable/disable
controls. It adds no interface or interaction.

## Context and terminology

Use the provisional **Runtime Security** context and its
[glossary](../../docs/contexts/runtime-security/CONTEXT.md).

Profile application is the only feature implemented in this round. Profile management,
filesystem/network isolation controls, and credential protection are future feature areas,
not pre-created packages or established additional bounded contexts. Revisit context
boundaries when those features are designed, particularly credential protection.

Ownership:

| Owner | Responsibility |
|---|---|
| Paseo | Workspaces, agent identity, providers, process lifecycle, plugin controls |
| nono | Profiles, capability resolution, enforcement, sandbox-aware OpenCode integration |
| nono-paseo | Selecting covered launches, supplying workspace scope, checking prerequisites, surfacing integration errors |

One distributable plugin package does not require the project to retain one bounded context
forever.

## Architecture

### Integration point

Use the supported server-side `agent.open.before` hook and return a launch wrap. Keep the
built-in OpenCode provider; do not implement a replacement provider or import Paseo internals.
The plugin has no client runtime.

Apply the hook to every opening of the built-in `opencode` provider, including creation,
resume, refresh, import, history, and background OpenCode agents. Other providers are unchanged.
Custom provider IDs are not implicitly classified as OpenCode.

For an agent attached to a workspace, use that workspace's directory as the filesystem scope.
An agent's requested working directory must resolve inside that scope; reject inconsistent
requests rather than widening access. For an agent without a workspace, use its requested
working directory as the scope.

Resolve existing directories to canonical absolute paths. Do not derive a wider permission
scope from the Git repository root, an ancestor directory, or a linked worktree's external
`.git` metadata. A symlink within the workspace must not grant access to an otherwise
ungranted target.

### nono integration

Use the fully qualified official pack `nolabs-ai/opencode`, not a new local copy of its policy.
The initial supported pack release is `0.4.2`. Changes to that supported baseline require
deliberate review and updated integration evidence, rather than a runtime auto-update.

Resolve the nono executable to an absolute path on the daemon host. Build the wrap as an
argument array, without shell interpolation. Pass the workspace scope explicitly to nono
because Paseo can initially launch the OpenCode server from its own `opencode-home` directory.
The launch must be noninteractive and must not accidentally grant that initial directory.

Use `nono run` so the pack's preparation hooks and normal runtime integration remain available.
The required launch prefix, with `ROOT` denoting the canonical workspace scope, is:

```text
<absolute-nono> run --silent --profile nolabs-ai/opencode
  --workdir ROOT --allow ROOT --allow /tmp -- <Paseo-provided command and arguments>
```

This is one argument array, not a multiline shell command. `--workdir ROOT` selects the
effective working directory; `--allow ROOT` explicitly supplies the workspace grant.
The pack's `workdir.access` setting alone is not a grant. `--silent` alone does not make
CWD consent noninteractive: without a covering grant, nono refuses startup. Do not substitute
bare `--allow-cwd`, which without `--workdir` would grant Paseo's initial launch directory.

Preserve the wrapped command, argument boundaries, and stdio transport. Paseo must launch with
piped stdin/stdout/stderr, not a PTY; do not use `--detached`. `--silent` suppresses nono
banners/status output while retaining the child's streams and fatal startup errors. It also
suppresses nono's diagnostic footer, so diagnostics must not depend on that footer. Do not
log credentials or introduce a PTY that changes machine-readable protocol bytes.

The official pack's preparation hooks still run under `--silent`, outside the sandbox.
nono captures their output rather than forwarding it into the child protocol. A failed
preparation hook warns and continues; it is not a fail-closed prerequisite check. Check
mandatory installed prerequisites explicitly and surface any resulting sandbox/server
startup failure. Do not assume a hook executes with `ROOT` as its own working directory;
`--workdir` changes the sandboxed child's directory, not the nono parent's directory.

Add recursive read/write access to the workspace scope and `/tmp` itself, not a startup-time
glob of existing temporary files. Retain the official pack's other grants and environment
behavior, including its current temporary-directory settings. Do not claim per-agent temporary
isolation: the pack's own temporary path is shared per user, and v1 explicitly permits `/tmp`.

Do not add project-discovery suppression or other compatibility workarounds that obsolete
OpenCode versions required. Use the supported current OpenCode v2 pack and preserve
workspace-local configuration and instructions.

### Dedicated OpenCode server

Paseo's launch-wrap path starts a dedicated OpenCode server for the agent, inside the wrap.
Use that path rather than connecting the agent to an already-running unsandboxed OpenCode
service. An incompatible external-server configuration must fail, not drop the wrap.
For the verified Paseo v2 path, Paseo supplies `opencode serve --hostname 127.0.0.1 --port 0`.
Do not append `--standalone`: that is an interactive-client flag, incompatible with `serve`.
Containment here comes from wrapping the server process itself.

Paseo remains responsible for OpenCode server cancellation, close, and cleanup. The plugin
does not create another agent transport or duplicate process-lifecycle machinery.
Its entrypoint returns cleanup that unregisters its contributions.

### Trust boundary and exclusions

The plugin itself is trusted, unsandboxed code on the daemon host.

The nono policy applies to the wrapped OpenCode process and its descendants. It does not
give the harness privileged filesystem access that is hidden from the agent's tools.
Paseo also uses launch wraps for supported stdio MCP children; those are not equivalent to
tools executed inside the Paseo daemon.

Paseo-native host tools, plugin-defined host operations, remote services, provider probes,
and draft/catalog discovery can run outside the OpenCode sandbox. In particular, an agent
can ask Paseo to create a terminal or perform orchestration outside this boundary. V1 does not
block or wrap those paths and must not advertise whole-workspace containment.

The effective official pack includes broader grants such as OpenCode configuration/data/state,
user caches, toolchains, `~/.claude`, `~/.codex`, and platform-specific paths. Inherited defaults
are part of the effective policy. Existing credentials and sensitive files reachable through
those grants, the workspace, `/tmp`, or inherited environment remain visible to the agent.
The pack's credential routes are not enabled by default.

## Source, tests, and installable artifact

Maintain sibling source and test trees with matching context/feature packages:

```text
src/
  index.server.ts
  runtime-security/
    profile-application/
      ...
test/
  runtime-security/
    profile-application/
      ...
  integration/
    Dockerfile
    ...
dist/
  paseo-plugin.json
  index.server.ts
  server/
    ...
```

`dist/` is generated, not the source of truth. It is the plugin directory installed into
Paseo. The build emits the required runtime entry and any additional modules in Paseo's
supported runtime layout. Preserve host-provided SDK modules as runtime externals.

Only runtime code, required metadata, and user-facing runtime documentation/assets belong in
the installable artifact. Do not include tests, fixtures, Docker tooling, development
dependencies, or the source checkout. Integration tests install this built artifact, so
packaging mistakes are exercised rather than bypassed.

Within profile application, separate Paseo launch handling from nono prerequisite checks
and invocation construction. Avoid speculative adapter frameworks, empty future-feature
directories, extra distributable packages, and a monorepo.

## Data flow

1. Paseo opens an agent and invokes the hook.
2. The hook returns unchanged for providers other than built-in OpenCode.
3. For OpenCode, obtain the applicable workspace scope, canonicalize and validate paths, and
   check the installed prerequisites without downloading or installing anything.
4. Construct `run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT
   --allow /tmp --` behind the absolute nono executable, using separate arguments. Return
   that wrap without changing read-only launch fields.
5. Paseo starts the dedicated OpenCode server through the prefix. nono resolves its policy,
   runs pack preparation, and enforces the sandbox before OpenCode executes.
6. Paseo drives the normal OpenCode session. Native tools execute under nono; excluded
   host-side paths remain outside that guarantee.
7. Reopening derives the wrap again. No saved agent flag substitutes for reapplying the hook.

## Errors and lifecycle behavior

- While the plugin is running, a missing nono executable, missing/unsupported pack, invalid
  workspace path, incompatible server configuration, conflicting wrap, or sandbox startup
  failure prevents the covered launch.
- Errors identify the failed prerequisite or operation and provide a safe corrective action.
  Do not silently widen access, install software, switch providers, or retry unsandboxed.
- Preserve unrelated launch configuration and environment. Do not introduce credential
  filtering or proxy configuration under the guise of this filesystem-integration feature.
- Use Paseo's existing plugin disable/enable controls. Disabling does not uninstall the
  plugin or remove the user's nono installation or pack.
- An absent, disabled, or failed-to-load plugin has no enforcement hook. Enforcement is not
  fail-closed in that state; document it explicitly. Enabling or disabling is governed by
  Paseo's reopen lifecycle, not an immediate interruption of an already-running turn.
- A plugin being listed as `running` is not proof that its prerequisites or a particular
  sandboxed agent launch succeeded.

## Testing expectations

### Unit tests

Use the repository's Node test runner and TDD. Cover:

- Provider selection, including background/history opens and unchanged non-OpenCode requests.
- Workspace scope selection, standalone-agent scope, canonical paths, and rejection of an
  agent directory outside its attached workspace.
- Argument boundaries for spaces and shell metacharacters, explicit `/tmp` access, and no
  accidental ancestor or original-launch-directory grant.
- Missing/unsupported prerequisites and contextual errors, without downloads.
- Preservation of unrelated request fields and cleanup of hook registration.

### Docker integration tests

Docker is the repository's integration runner. No Linux VM fallback.

Build a disposable environment containing a real Paseo daemon, the generated plugin artifact,
nono, the official OpenCode pack, and OpenCode. Use a deterministic local model endpoint to
drive a real OpenCode tool-execution turn, without paid model credentials in the suite.
Do not replace Paseo, nono, OpenCode, or the plugin with mock processes.

Pin image digests, tool versions, pack versions, and fixture dependencies. Initial version
references are Paseo `0.18.2`, OpenCode `2.3.2`, nono `0.83.0`, and pack `0.4.2`; check their
Linux distribution inputs when implementing the test image. Use the corresponding Paseo SDK
for typechecking. The plugin manifest must not claim support for Paseo versions older than
the APIs actually used.

Required observations:

1. The built artifact contains only installable runtime content. Install it into the
   disposable daemon as `nono-paseo` and require that exact plugin to reach `running`.
2. Before sandboxing, the same test user can read and write the denied-path fixtures.
   Put those fixtures outside `/tmp` and every effective upstream pack grant. This proves
   later denial is caused by nono rather than Docker mounts or Unix ownership.
3. An actual OpenCode turn can read/write its worktree and read/write `/tmp`.
4. The turn cannot read or modify an unrelated home-directory fixture or sibling-workspace
   fixture, including through a workspace symlink. Verify denied contents remain unchanged
   from the trusted test driver.
5. Confirm the OpenCode server is actually launched through nono and does not reuse an
   unsandboxed shared service.
6. Close/reopen or resume the agent and repeat an enforcement assertion.
7. A broken prerequisite fails a covered launch without creating an unwrapped replacement.
8. Disable the plugin without uninstalling it; a subsequent launch no longer receives this
   plugin's wrap. Re-enable and verify wrapping returns.
9. Closing an agent and stopping the disposable daemon leave no test-owned server running.

Also exercise the launch transport directly with the official pack: the child working directory
and `PWD` must be `ROOT`, not Paseo's initial launch directory; stdin/stdout must be non-TTY;
and a binary payload including NUL and non-ASCII bytes must round-trip unchanged through the
wrap. Verify the initial launch directory remains ungranted using a fixture outside `/tmp`
and every upstream grant.

Require actual kernel enforcement. Unsupported or unavailable Docker/kernel capability
is a failed/unavailable integration gate, never a successful skipped sandbox assertion.
Do not mount the host home, host credentials, or Docker socket into the test environment.
Do not require privileged containers or disable Docker's seccomp policy for v1's baseline.
Retain useful failure diagnostics without logging credentials.

### Verification and evidence

Implementation must satisfy the repository baseline: `pnpm run typecheck`, `pnpm test`,
the build/artifact checks, and Docker integration tests. After installation, run
`paseo plugin reload nono-paseo` and `paseo plugin ls` against the intended daemon and require
the exact plugin to be `running`.

Also complete one real local sandboxed OpenCode smoke turn before implementation handoff.
Do not enable plugins on the user's existing daemon or install software there without the
required explicit authorization. Missing authorization or prerequisites is a blocker,
not a passing smoke check. Documentation-only specification changes do not run plugin gates.

## Rollout and migration

This repository currently has no implemented plugin or saved plugin configuration to migrate.

- Provide explicit setup instructions for installing the prerequisites, building the artifact,
  installing that directory, and enabling the plugin using Paseo's existing controls.
- Document supported/tested versions, Linux Docker requirements, current macOS expectations,
  effective filesystem access, and the difference between sandboxed harness execution and
  whole-workspace containment.
- Explain the trust of upstream pack preparation and global plugin/skill wiring before the
  user installs the pack. The plugin itself does not perform that setup automatically.
- State that enabling affects existing agents through Paseo's reopen behavior; it does not
  retroactively sandbox processes already executing.
- Preserve the current repository verification conventions; do not implement the deferred
  policy or credential features as installation conveniences.

## Follow-up issues

These are deliberately outside acceptance for this feature:

- [#2: Codex support](https://github.com/sflandergan/nono-paseo/issues/2)
- [#9: Claude Code support](https://github.com/sflandergan/nono-paseo/issues/9)
- [#5: Per-project profile management](https://github.com/sflandergan/nono-paseo/issues/5)
- [#8: Private per-agent temporary storage](https://github.com/sflandergan/nono-paseo/issues/8)
- [#4: Paseo host-tool containment](https://github.com/sflandergan/nono-paseo/issues/4)
- [#6: Credential protection](https://github.com/sflandergan/nono-paseo/issues/6)
- [#7: Narrower upstream pack grants](https://github.com/sflandergan/nono-paseo/issues/7)
- [#3: Bounded linked-worktree Git metadata access](https://github.com/sflandergan/nono-paseo/issues/3)

## Design validation and remaining questions

The design was checked against the previously empty architecture/context authorities and the
current upstream contracts. The glossary now distinguishes workspace, harness, sandbox,
profile application, and credential protection; a workspace is not renamed a sandbox.
Source packages are deliberately separate from the installed plugin layout.

On 2026-12-06, a disposable official `ghcr.io/nolabs-ai/nono:0.83.0` ARM64 container ran on
Docker Desktop's `7.0.14-linuxkit` kernel with all capabilities dropped and
`no-new-privileges`. nono reported Landlock fully enforced; a granted directory was writable,
ungranted home-directory reads/writes were denied, and a sentinel stayed unchanged. This
validated Docker feasibility only, not the unimplemented plugin-to-OpenCode chain.

Additional source review and disposable-container probes confirmed explicit workdir/grant
semantics, official-pack preparation under `--silent`, and byte-preserving piped stdio.
An independent repeat with nono `0.83.0` and the installed official pack `0.4.2` verified
the exact required prefix, non-TTY streams, workspace and `/tmp` read/write, denied access
to the original launch directory and an unrelated directory, unchanged denied sentinels,
and unchanged binary bytes `00 01 02 41 42 43 ff`. No host directories were mounted.
Those findings are reflected in the required prefix and transport assertions above; they
still do not substitute for the future full plugin integration tests.

No product or architectural decision remains open for v1. Linux tool acquisition, exact
build commands, and detailed test implementation are implementation-planning work, not
permission to change the approved boundaries.

## References

- [Paseo launch wraps and hooks](https://paseo.sh/docs/plugins/hooks.md)
- [Paseo runtime and artifact contracts](https://paseo.sh/docs/plugins/reference.md)
- [Paseo plugin preparation and publication](https://paseo.sh/docs/plugins/publishing.md)
- [Official OpenCode pack](https://github.com/nolabs-ai/nono-packs/tree/main/opencode)
- [nono in Docker](https://nono.sh/docs/cli/operations/containers.md)
