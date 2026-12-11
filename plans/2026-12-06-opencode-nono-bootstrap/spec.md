# First nono-governed OpenCode plugin

Status: Initial design reviewed on 2026-12-06; F02 design amendment approved on 2026-12-09.
Implementation is complete, and review round 01 passed ordinary daemon-home acceptance with the
approved generated-bridge read grant on 2026-12-09. The earlier blocked run remains recorded in that
round's evidence. On 2026-12-11 the maintainer approved R28: the plugin now pulls the official
OpenCode pack automatically on the first covered launch when it is missing, replacing the
user-installed prerequisite and fail-closed refusal for that case.
This is a specification, not an implementation plan.

## Goal

Deliver the first usable nono-paseo plugin: when enabled, it launches Paseo's built-in OpenCode
agents through nono's official OpenCode pack. Include automated Docker integration tests that
exercise the actual installed plugin, Paseo daemon, nono, and OpenCode through Testcontainers.

The initial filesystem policy is the official pack's effective policy, plus explicit read/write
access to the workspace directory and all of `/tmp`, and read access to Paseo's generated
OpenCode bridge directory. It is not a claim that those are the only accessible paths. The upstream
pack includes runtime, configuration, state, cache, toolchain, and platform grants. The bridge
read grant is additive; it does not remove write access supplied by another grant.

## Non-goals

- Codex and Claude Code support.
- Per-project settings, profile selection, profile editing, or a policy-management UI.
- A plugin-owned replacement for the official pack's filesystem or network policy.
- Private per-agent temporary storage or isolation of OpenCode's shared state.
- Credential protection: v1 does not keep real credentials out of the sandbox.
- Containment of the entire Paseo workspace, trusted daemon, or its host-executed tools.
- Automatically granting external Git-worktree metadata, dependency stores, the whole daemon
  home, or other paths when project commands fail.
- Installing or relocating Paseo's bridge, or modifying global OpenCode configuration.
- Automatic installation or updates of nono or OpenCode, or automatic updates of an already
  installed nono pack. Pulling the missing official OpenCode pack on first use is in scope; see
  [Automatic official pack bootstrap](#automatic-official-pack-bootstrap).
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
| nono-paseo | Selecting covered launches, supplying workspace scope and the bounded bridge read path, checking prerequisites, surfacing integration errors |

One distributable plugin package does not require the project to retain one bounded context
forever.

## Architecture

### Integration point

Use the supported server-side `agent.open.before` hook to apply the profile through Paseo's
required `wrap` field. Keep the built-in OpenCode provider; do not implement a replacement provider or import Paseo internals.
The plugin has no client runtime.

Apply the hook to every opening of the built-in `opencode` provider, including creation,
resume, refresh, import, history, and background OpenCode agents. Other providers are unchanged.
Custom provider IDs are not implicitly classified as OpenCode.

For an agent attached to a workspace, use that workspace's directory as the filesystem scope:
a local workspace uses its local project directory; a worktree workspace uses that worktree's
directory. Select the directory from the attached workspace; do not substitute the source
checkout for a worktree's directory.
An agent's requested working directory must resolve inside that scope; reject inconsistent
requests rather than widening access. For an agent without a workspace, use its requested
working directory as the scope.

Resolve existing directories to canonical absolute paths. Do not derive a wider permission
scope from the Git repository root, an ancestor directory, or a linked worktree's external
`.git` metadata. The plugin canonicalizes and validates the scope it grants; nono and the OS
enforce access through symlinks. A workspace symlink must not grant access to an otherwise
ungranted target; the plugin does not implement filesystem interception.

### nono integration

Use the fully qualified official pack `nolabs-ai/opencode`, not a new local copy of its policy.
The initial tested pack release is `0.4.2`. Users install and update nono and OpenCode
themselves. When the official pack is missing, the plugin pulls the unversioned
`nolabs-ai/opencode` reference on the first covered launch; it never updates an installed pack.
Document the versions tested together and pin them in integration tests.
Check prerequisite availability and whether the installed profile can be used, but do not
reject an installation solely because its version differs from the tested baseline.
Automatic upgrades of the tested baseline through GitHub Actions are later work; they do not
make the plugin an installer or updater of nono or OpenCode on the daemon host.

Discover the installed nono executable through the daemon's `PATH` and resolve it to an
absolute path, as required by [Paseo's launch contract](https://paseo.sh/docs/plugins/hooks.md#launch-wraps).
Users do not need to configure an absolute path. Build the nono invocation as an argument array, without
shell interpolation. Pass the workspace scope explicitly to nono because [Paseo starts the OpenCode server in its own `opencode-home` directory](https://paseo.sh/docs/plugins/hooks.md#run-the-harness-behind-a-launch-wrap).
The launch must be noninteractive and must not accidentally grant that initial directory.

Use `nono run` so the pack's preparation hooks and normal runtime integration remain available.
The plugin supplies the following executable and launch arguments through Paseo's `wrap` field,
with `ROOT` denoting the canonical workspace scope and `BRIDGE` the validated canonical
`<PASEO_HOME>/runtime/opencode` directory:

```text
<absolute-nono> run --silent --profile nolabs-ai/opencode
  --workdir ROOT --allow ROOT --allow /tmp --read BRIDGE --
```

This is one argument array, not a multiline shell command. Paseo appends its OpenCode command
and arguments and starts nono; nono establishes the sandbox and starts OpenCode inside it.
`--workdir ROOT` selects the effective working directory; `--allow ROOT` explicitly supplies
the workspace grant.
The pack's `workdir.access` setting alone is not a grant. `--silent` alone does not make
CWD consent noninteractive: without a covering grant, nono refuses startup. Do not substitute
bare `--allow-cwd`, which without `--workdir` would grant Paseo's initial launch directory.
These grant and consent semantics are defined in [nono 0.83.0's sandbox preparation](https://github.com/nolabs-ai/nono/blob/v0.83.0/crates/nono-cli/src/sandbox_prepare.rs#L1889-L1926).

Preserve the OpenCode command, argument boundaries, and Paseo-provided non-PTY stream
configuration. Paseo 0.18.2 starts the OpenCode server with stdin ignored and stdout/stderr
piped; the hook does not change that configuration. Do not pass nono `--detached`.
`--silent` suppresses nono banners/status output while retaining the child's streams and fatal startup errors. It also
suppresses nono's diagnostic footer, so diagnostics must not depend on that footer. Do not
log credentials or introduce a PTY that changes machine-readable protocol bytes.

The official pack's preparation hooks still run under `--silent`, outside the sandbox.
nono captures their output rather than forwarding it into the child protocol. A failed
preparation hook warns and continues; it is not a fail-closed prerequisite check. Check
mandatory installed prerequisites explicitly and surface any resulting sandbox/server
startup failure. Do not assume a hook executes with `ROOT` as its own working directory;
`--workdir` changes the sandboxed child's directory, not the nono parent's directory.
Paseo retains control of the OpenCode session and lifecycle; nono governs the server process
and descendants. Pack preparation remains trusted host execution outside that boundary.
See nono 0.83.0's [hook invocation and failure handling](https://github.com/nolabs-ai/nono/blob/v0.83.0/crates/nono-cli/src/execution_runtime.rs#L581-L606)
and [captured hook streams](https://github.com/nolabs-ai/nono/blob/v0.83.0/crates/nono-cli/src/hook_runtime.rs#L169-L191).

Add recursive read/write access to the workspace scope and `/tmp` itself, not a startup-time
glob of existing temporary files. Retain the official pack's other grants and environment
behavior, including its current temporary-directory settings. Do not claim per-agent temporary
isolation: the pack's own temporary path is shared per user, and v1 explicitly permits `/tmp`.

### Automatic official pack bootstrap

The official pack is the one host-side installation the plugin performs. Trust remains with the
operator's installed nono and its signed registry pack: a full `nono pull nolabs-ai/opencode` runs
the pack's normal installation and may add OpenCode plugin/skill wiring in user configuration.
Document that consequence; do not use `--fetch-only` or modify global configuration directly.

Inspect the installed profile first with `nono profile show nolabs-ai/opencode --json`. Pull only
when that command reports a missing `nolabs-ai/opencode` profile, then inspect it again. An
installed profile, including one whose description is unusable, is never pulled or updated. Run
one pull for concurrent covered openings and complete the check inside Paseo's 30-second hook
budget, using the opening's abort signal for the pull as well as the inspections. The pull uses
the same canonical executable discovered on the daemon `PATH` and an argument array, not a shell
command.

A failed pull, a still-missing profile, or an unusable profile after the pull refuses the covered
launch with the failed operation, the nono diagnostic, and a manual `nono pull nolabs-ai/opencode`
repair action. Never retry unsandboxed, install a different pack, or widen access to recover from a
bootstrap failure. Reopening retries the inspection and can pull again while the pack is missing.

### Generated OpenCode bridge access

Paseo 0.18.2 generates its OpenCode bridge beneath the daemon home, outside the ordinary pack
grants. A real fresh-install run with `/home/paseo/.paseo` failed to read the v2 bridge's
`package.json`; plugin `running` status did not establish a successful launch. The round's
recorded 2026-12-09 failure evidence remains historical evidence, not proof that this amendment
has been implemented.

Add exactly one read grant for `BRIDGE`. Do not grant the daemon home, its `runtime` parent,
`opencode-home`, configuration, credentials, agent state, or logs. Other existing grants still
apply; this rule describes what the plugin adds, not universal denial of those files.

Resolve the path in the trusted plugin process for each covered opening:

1. Require a nonempty absolute `process.env.PASEO_HOME`. Standard CLI foreground/managed and
   desktop launches in the pinned Paseo release supply the selected absolute home, including
   custom `--home`. Never derive the home from `request.env`, workspace files, or agent metadata,
   and do not fall back to a guessed default or expand relative/tilde input.
2. Canonicalize and validate that existing daemon home with the existing directory type.
   A symlinked daemon home is supported.
3. Join the canonical home with `runtime/opencode`, then canonicalize and validate that existing
   directory. Require its canonical path to equal that fixed joined path. A redirect of
   `runtime` or `opencode` to another location is refused rather than turned into a different or
   broader grant. This is path validation, not protection against later trusted-host mutation.
4. Pass the validated bridge directory and workspace scope as distinct named, typed inputs to
   launch construction. Serialize each path as one argument; never interpolate a shell command.

The directory, not an individual digest or file, is the grant boundary. Paseo creates this
parent during provider initialization before plugins start. The v2 digest directory can be
created after the open hook and before spawning nono. It contains `package.json`, `server.js`,
and `state.mjs`; directory read access covers them, newly materialized versions, and atomic
file replacement. It also exposes older bridge bundles and any other contents of this generated
directory. The plugin neither creates the directory nor copies or edits bridge assets.

Missing/relative daemon environment, missing/non-directory/unresolvable paths, or redirected
generated paths prevent the covered launch with operation/path context and a safe corrective
action. Do not retry with an ancestor grant, move state under `/tmp`, or run unsandboxed.
The supported arrangement uses Paseo's standard launchers and its unredirected generated
subtree. A nonstandard launcher must supply the actual absolute home.

For an ordinary daemon home outside all effective read/write grants, the bridge receives read
access without write access. If the home is beneath the granted workspace, `/tmp`, or an upstream
read/write grant, `--read` does not downgrade that access. V1 does not reject such overlap or add
a policy-rewriting mechanism; it documents the limitation and does not promise immutable bridge
assets there. Moving the daemon home under `/tmp` is not ordinary-install acceptance.

Relocation is deferred: the pinned public hook exposes neither the generated bridge URL nor a
relocation field. Paseo's pre-existing managed bridge in OpenCode configuration is not a
fresh-install prerequisite or a workaround this plugin installs. No new dependency, private
Paseo import, installer, or global configuration mutation is introduced.

R28's installation-responsibility reconsideration was approved on 2026-12-11: the first covered
launch pulls the missing official pack as described above. Only that bootstrap is authorized;
nono, OpenCode, pack updates, and global configuration changes remain outside this feature.

### OpenCode configuration compatibility

Do not add project-discovery suppression or other compatibility workarounds that obsolete
OpenCode versions required. Use the tested OpenCode v2 integration and preserve
workspace-local configuration and instructions.

### Dedicated OpenCode server

Paseo's supported launch path starts a dedicated OpenCode server for the agent under nono.
Use that path rather than connecting the agent to an already-running unsandboxed OpenCode
service. An incompatible external-server configuration must fail, not bypass profile application.
For the verified Paseo v2 path, Paseo supplies `opencode serve --hostname 127.0.0.1 --port 0`.
Do not append `--standalone`: that is an interactive-client flag, incompatible with `serve`.
Containment comes from running the server process itself under nono.

Paseo remains responsible for OpenCode server cancellation, close, and cleanup. The plugin
does not create another agent transport or duplicate process-lifecycle machinery.
Its entrypoint returns cleanup that unregisters its contributions.

### Trust boundary and exclusions

The plugin itself is trusted, unsandboxed code on the daemon host.

The nono policy applies to the OpenCode process launched under nono and its descendants. It does not
give the harness privileged filesystem access that is hidden from the agent's tools.
Paseo also supports applying launch arguments to stdio MCP children; those are not equivalent to
tools executed inside the Paseo daemon.

Paseo-native host tools, plugin-defined host operations, remote services, provider probes,
and draft/catalog discovery can run outside the OpenCode sandbox. In particular, an agent
can ask Paseo to create a terminal or perform orchestration outside this boundary. V1 does not
block or sandbox those paths and must not advertise whole-workspace containment.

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
```

`dist/` is generated, not the source of truth. It is the plugin directory installed into
Paseo. Bundle the actual source entry into the runtime entry with esbuild and copy the manifest.
The initial artifact needs only those two files. Preserve host-provided SDK modules as runtime
externals; do not generate a separate implementation of the entrypoint.

Only runtime code, required metadata, and user-facing runtime documentation/assets belong in
the installable artifact. Do not include tests, fixtures, Docker tooling, development
dependencies, or the source checkout. Integration tests install this built artifact, so
packaging mistakes are exercised rather than bypassed.

Within profile application, separate Paseo launch handling from nono prerequisite checks
and argument construction. Name the operation **profile application** and use names such as
`applyProfile` and `buildNonoArguments`. Keep `wrap` and related type names only where Paseo's
public SDK requires them; do not introduce project-owned wrapper terminology. Avoid speculative
adapter frameworks, empty future-feature directories, extra distributable packages, and a monorepo.

## Data flow

1. Paseo opens an agent and invokes the hook.
2. The hook returns unchanged for providers other than built-in OpenCode.
3. For OpenCode, obtain the applicable workspace scope, canonicalize and validate paths,
   resolve the trusted daemon-home bridge directory, and check the installed prerequisites,
   pulling the missing official pack once before rechecking.
4. Construct `run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT
   --allow /tmp --read BRIDGE --` behind the absolute nono executable, using separate arguments. Return
   those arguments through the SDK field without changing read-only launch fields.
5. Paseo appends its `opencode serve` command and arguments to the prefix and launches nono.
   nono resolves its policy, runs pack preparation, establishes the sandbox, and starts the
   dedicated OpenCode server inside it.
6. Paseo drives the normal OpenCode session. Native tools execute under nono; excluded
   host-side paths remain outside that guarantee.
7. Reopening applies the profile again. No saved agent flag substitutes for reapplying the hook.

## Errors and lifecycle behavior

- While the plugin is running, a missing nono executable, missing/unusable pack, invalid
  workspace/daemon-home/bridge path, redirected generated subtree, incompatible server
  configuration, conflicting launch arguments, or sandbox startup failure prevents the covered launch.
- Errors identify the failed prerequisite or operation and provide a safe corrective action.
  Do not silently widen access, install nono or OpenCode, update an installed pack, switch
  providers, or retry unsandboxed. The authorized automatic pull is reported when it fails.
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
- Scope selection for local-project workspaces and worktree workspaces, standalone-agent
  scope, canonical paths, and rejection of an agent directory outside its attached workspace.
- Argument boundaries for spaces and shell metacharacters, explicit `/tmp` access, and no
  accidental ancestor or original-launch-directory grant.
- Trusted plugin-process `PASEO_HOME`, including custom homes and a symlinked daemon home;
  agent-supplied environment cannot select the read grant. Reject missing/empty/relative/tilde
  home values, invalid directories, and redirects of the fixed generated subtree. No directory
  creation or permission fallback is allowed.
- A first-open fixture where `runtime/opencode` exists but its v2 digest package does not yet
  exist. Validate only the generated parent, not a future digest.
- The exact launch vector includes a separate `--read BRIDGE`, never an additional daemon-home
  `--allow`. Keep the exact vector assertion at the nono owning layer.
- Missing or unusable prerequisites and contextual errors, including a failed automatic pull,
  without rejection solely for a version differing from the documented tested baseline.
- Automatic pack bootstrap: a missing pack is pulled once and rechecked before launch, an
  installed pack is not pulled, concurrent openings share one pull, an unusable profile is not
  pulled, and cancellation stops the check. Bound the whole check by the hook budget.
- Preservation of unrelated request fields. Verify registration cleanup through the installed
  plugin's disable/re-enable lifecycle below rather than a separate entrypoint-forwarding test.

### Docker integration tests

Docker is the repository's integration runner, managed through Testcontainers for Node.js.
Use its image builds, file copying, readiness checks, port mapping, execution, and cleanup
instead of a custom Docker CLI management layer. No Linux VM fallback.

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
3. With a private daemon home outside the workspace, `/tmp`, and every effective pack grant,
   an actual OpenCode turn can read/write its worktree and read/write `/tmp`. Keep configuration,
   environment, CLI `--home`, logs, and cleanup consistently pointed at that ordinary home.
   Do not preinstall a managed bridge in OpenCode configuration to mask generated-asset access.
4. The turn cannot read or modify an unrelated home-directory fixture or sibling-workspace
   fixture, including through a workspace symlink. Verify denied contents remain unchanged
   from the trusted test driver.
5. Confirm the OpenCode server is actually launched through nono and does not reuse an
   unsandboxed shared service.
6. Close/reopen or resume the agent and repeat an enforcement assertion.
7. A broken prerequisite still fails a covered launch without creating a replacement running
   without nono; the specific missing-pack case instead proves the automatic pull restores the
   official pack and the launch proceeds under nono.
8. Disable the plugin without uninstalling it; a subsequent launch no longer has this
   profile application, demonstrating that its contribution was removed. Re-enable and verify
   profile application returns.
9. Closing agents and stopping the disposable daemon leave none of their OpenCode servers running.
10. The normal-layout turn loads the generated v2 bridge and exposes observable Paseo bridge
    tool registration. It can read a generated bridge asset, but cannot overwrite it or create
    a file beside it. Require permission errors and verify unchanged bytes/absent output from the
    trusted driver. It also cannot read a trusted-driver-seeded sentinel outside the bridge
    subtree but inside the daemon home. Prove the same test user can perform those operations
    unsandboxed first, and confirm the fixtures are outside every effective read/write grant.
    Record the canonical bridge path, actual `--read` argument, and effective grants. A launch
    argument or `running` status alone is not bridge functionality or enforcement evidence.

Require actual kernel enforcement. Unsupported or unavailable Docker/kernel capability
is a failed/unavailable integration gate, never a successful skipped sandbox assertion.
Do not mount the host home, host credentials, or Docker socket into the container running
Paseo/OpenCode. Testcontainers' separate trusted resource-reaper helper may mount the Docker
socket for cleanup. Keep it unprivileged; do not require privileged containers or disable
Docker's seccomp policy for v1's baseline.
Retain useful failure diagnostics without logging credentials.

### Verification and evidence

Implementation must satisfy the repository baseline: `pnpm run typecheck`, `pnpm test`,
the build/artifact checks, and Docker integration tests. After installation, run
`paseo plugin reload nono-paseo` and `paseo plugin ls` against the intended daemon and require
the exact plugin to be `running`.

The real sandboxed turn and plugin reload/status checks run against the disposable Docker
daemon. No separate binary-transport suite or smoke turn on the user's existing daemon is
required. Documentation-only specification changes do not run plugin gates.

## Rollout and migration

No new saved plugin setting, dependency, or data migration is required for the F02 amendment.
Reloading the changed plugin applies the additional read grant through Paseo's normal reopen
lifecycle; no process already executing is retroactively resandboxed.

- Provide explicit setup instructions for installing the prerequisites, building the artifact,
  installing that directory, and enabling the plugin using Paseo's existing controls.
- Document tested versions, Linux Docker requirements, current macOS expectations,
  effective filesystem access, and the difference between sandboxed harness execution and
  whole-workspace containment.
- Explain the trust of upstream pack preparation and global plugin/skill wiring: if the pack is
  missing, the plugin performs that setup automatically on the first covered launch by running a
  full `nono pull`. It never installs nono or OpenCode or updates an installed pack.
- State that enabling affects existing agents through Paseo's reopen behavior; it does not
  retroactively sandbox processes already executing.
- Preserve the current repository verification conventions; do not implement the deferred
  policy or credential features as installation conveniences.
- Document the standard-launcher absolute `PASEO_HOME` requirement, custom-home support,
  generated-subtree redirect refusal, bridge read grant, and overlapping-grant limitation.
  Ordinary-install compatibility remains unaccepted until the amended integration gate passes.

### Required implementation-plan documentation tasks

The implementation plan must include tasks to update `docs/ARCHITECTURE.md` and `README.md`
before implementation handoff. These updates are part of this feature's acceptance, not
optional future work:

- Rewrite `docs/ARCHITECTURE.md` as a description of the approved design: the Runtime Security
  context, component responsibilities, Paseo launching OpenCode through nono with the plugin's
  prefix, the process enforcement boundary, and source versus installable artifact structure.
  Remove implementation instructions; keep the description structural and minimal, and leave
  volatile acceptance facts in the evidence artifact.
- Rewrite `README.md` to lead with the initial OpenCode-only plugin release, user-installed nono
  and OpenCode prerequisites, automatic first-use pack bootstrap, tested compatibility, setup,
  effective filesystem grants, and exclusions.
  Describe Codex, Claude Code, private temporary storage, and credential protection as future
  work.

The documentation task's completion check is a full read of both files against the implemented
behavior and this specification, with consistent ownership, launch flow, compatibility, and
security-boundary descriptions. The plan must name these files and this check explicitly.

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

## Design validation

The design was checked against the previously empty architecture/context authorities and the
current upstream contracts. The glossary now distinguishes workspace, harness, sandbox,
profile application, and credential protection; a workspace is not renamed a sandbox.
Source packages are deliberately separate from the installed plugin layout.

On 2026-12-06, a disposable official `ghcr.io/nolabs-ai/nono:0.83.0` ARM64 container ran on
Docker Desktop's `7.0.14-linuxkit` kernel with all capabilities dropped and
`no-new-privileges`. nono reported Landlock fully enforced; a granted directory was writable,
ungranted home-directory reads/writes were denied, and a sentinel stayed unchanged. This
validated Docker feasibility only, not the unimplemented plugin-to-OpenCode chain.

On 2026-12-09, review round 01's real ordinary-layout run confirmed F02: the generated bridge
was outside the effective policy and startup failed with `EACCES` on its `package.json`.
The maintainer approved the bounded bridge read grant, additive-policy acceptance boundary,
and fail-closed path-resolution rules above. This is backend-only and adds no UI workflow.
The amendment changes design authority, not the failed run's result: implementation and fresh
runtime acceptance are pending in review round 01.

The terminology remains consistent with the Runtime Security glossary: the workspace supplies
scope, nono supplies sandbox enforcement, and Paseo owns bridge generation and lifecycle.
No new domain concept requires a glossary entry. R28 is now resolved and authorization for the
automatic pack pull is recorded in ADR 0001; its host-side setup trust is a deliberate reversal of
the original user-installed prerequisite.

## References

- [Paseo launch arguments and hooks](https://paseo.sh/docs/plugins/hooks.md)
- [Paseo runtime and artifact contracts](https://paseo.sh/docs/plugins/reference.md)
- [Paseo plugin preparation and publication](https://paseo.sh/docs/plugins/publishing.md)
- [Official OpenCode pack](https://github.com/nolabs-ai/nono-packs/tree/main/opencode)
- [nono in Docker](https://nono.sh/docs/cli/operations/containers.md)
- [Testcontainers for Node.js](https://node.testcontainers.org/)
- [esbuild build API](https://esbuild.github.io/api/#build)
