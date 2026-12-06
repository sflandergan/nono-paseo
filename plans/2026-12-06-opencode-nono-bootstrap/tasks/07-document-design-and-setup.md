# Task 07: Document the approved design and setup

**Objective:** Rewrite the repository's architecture and README to describe the implemented plugin, its tested compatibility, setup, effective access, and exclusions.

**Files:**
- Modify: `docs/ARCHITECTURE.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: the implemented behavior from Tasks 01–06 and the approved spec.
- Produces: user-facing setup guidance and an accurate implementation status for handoff.

- [ ] **Step 1: Replace `docs/ARCHITECTURE.md` with the approved design description**

```markdown
# Architecture

## Status

The first plugin is implemented: built-in OpenCode launches run through nono's official
`nolabs-ai/opencode` pack. Codex support, profile management, private temporary storage, host-tool
containment, and credential protection remain future work.

## Runtime Security context

[Runtime Security](contexts/runtime-security/CONTEXT.md) is the provisional bounded context. This
release implements profile application only: the association of a nono profile and a workspace
scope with a harness launch. A workspace is not itself a security boundary; the sandbox around the
launched OpenCode process and its descendants is.

## Responsibilities

- Paseo owns workspaces, agent identity, providers, process lifecycle, and plugin controls.
- nono owns profiles, capability resolution, enforcement, and its OpenCode pack integration.
- nono-paseo selects covered launches, supplies the workspace scope, checks installed prerequisites,
  and surfaces integration errors. It is trusted, unsandboxed code on the daemon host.

## Launch flow

The plugin registers the server-side `agent.open.before` hook from `index.server.ts`. For the
built-in `opencode` provider it reads the attached workspace's directory (or the requested working
directory for a standalone agent), canonicalizes it, and rejects a requested working directory
outside that scope. It finds the nono executable on the daemon PATH, checks that
`nolabs-ai/opencode` is installed and resolvable, and returns a launch wrap:

    <absolute-nono> run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT --allow /tmp --

`ROOT` is the canonical workspace directory. The array is passed without shell interpolation.
Paseo appends `opencode serve --hostname 127.0.0.1 --port 0`; the dedicated server and its
descendants run inside the nono sandbox. Other providers are unchanged, and no client runtime ships.

## Enforcement boundary

The pack's effective policy, including inherited groups, plus `--allow ROOT` and `--allow /tmp`
governs the wrapped server. It is not whole-workspace containment: Paseo host tools, plugin host
operations, remote services, provider probes, and pack preparation hooks run outside it. Existing
credentials reachable through granted paths or inherited environment remain visible. Disabling,
removing, or failing to load the plugin removes the hook; enforcement is not fail-closed then.

## Source and installable artifact

Production source lives in `src/`, with matching tests in `test/`. `scripts/build.mjs` generates
`dist/` containing only `paseo-plugin.json`, `index.server.ts`, and `server/...` modules; the
artifact is the directory installed into Paseo. Host-provided `@getpaseo/*` modules stay external.
Docker integration tests install this artifact into a disposable daemon.
```

It intentionally contains no implementation instructions and keeps an accurate status.

- [ ] **Step 2: Replace `README.md` with the initial-release guidance**

```markdown
# nono-paseo

Runs Paseo's built-in OpenCode agents through [nono](https://nono.sh/)'s official OpenCode pack,
so the harness server and its descendants execute inside an OS-enforced sandbox.

## Status

The OpenCode-only plugin is available. Codex and Claude Code support, profile management, private
per-agent temporary storage, host-tool containment, and credential protection are future work.

## Tested compatibility

Verified together: Paseo 0.18.2, OpenCode 2.3.2, nono 0.83.0, and pack `nolabs-ai/opencode` 0.4.2.
The manifest requires Paseo >=0.18.2. Other versions are not rejected, but are untested.
Docker integration is Linux-only; on macOS the same disposable Docker environment is used and no
Linux VM fallback exists.

## Setup

1. Install nono from https://nono.sh and put it on the daemon's PATH.
2. Install the pack: `nono pull nolabs-ai/opencode@0.4.2`.
3. Install OpenCode 2.3.2 with `curl -fsSL https://opencode.ai/v2/install | bash -s -- --version 2.3.2`.
4. Run `pnpm install`, `pnpm run build`, then `paseo plugin install ./dist`.
5. Enable the plugin with Paseo's plugin controls. Existing agents receive the wrap on their next
   reopen; already-running turns are not interrupted.

The plugin never downloads or updates nono, OpenCode, or packs. Disabling the plugin does not
uninstall it or remove your nono installation.

## Effective access

The launch grants read/write access to the workspace directory and `/tmp`, plus the official pack's
own grants: OpenCode configuration, data, state and caches, user caches, toolchains, git config and
platform paths. `--workdir` makes the workspace directory the effective working directory; the
initial `opencode-home` launch directory is not granted. Temporary storage is shared per user, not
private per agent. Credentials and sensitive files reachable through granted paths or inherited
environment remain visible to the agent.

## Limits

This is harness execution containment, not whole-workspace containment. Paseo host-executed tools,
plugin host operations, remote services, provider probes, and the pack's trusted preparation hooks
run outside the sandbox. An absent, disabled, or failed-to-load plugin provides no hook; enforcement
is not fail-closed in that state, and a `running` status does not prove a particular launch was
sandboxed. Pack preparation is trusted host execution; review the upstream pack and its global hook
and skill wiring before installing it.
```

- [ ] **Step 3: Completion check**

Read both files in full against the implemented behavior and the approved spec. Confirm that ownership, launch flow, tested compatibility, effective filesystem access, and the security boundary agree across both files and with the code. Confirm neither file advertises whole-workspace containment, credential protection, private temporary storage, or automatic installation. Correct any mismatch inline.

This documentation task has no application verification gate; it is part of this feature's acceptance.

- [ ] **Step 4: Commit**

```bash
git add docs/ARCHITECTURE.md README.md
git commit -m "docs: describe the implemented OpenCode profile application"
```
