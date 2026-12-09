# nono-paseo

A [Paseo](https://paseo.sh/) server plugin that runs Paseo's built-in OpenCode agents under
[nono](https://nono.sh/) and its official `nolabs-ai/opencode` profile.

## Status

Profile application for OpenCode is implemented. While the plugin is enabled, every opening of the
built-in `opencode` provider — create, resume, refresh, import, history, and background agents —
receives a nono launch prefix; other providers pass through unchanged. The sandboxed OpenCode server
gets read/write access to the agent's workspace directory and `/tmp`, read access to Paseo's
generated OpenCode bridge directory, and the official pack's inherited grants.

Codex and Claude Code support, private per-agent temporary storage, narrower upstream policy,
Paseo host-tool containment, and credential protection are future work. This plugin does not
provide whole-workspace containment or keep credentials out of the sandbox.

Acceptance: on 2026-12-09 a fresh ordinary-layout run with `PASEO_HOME=/home/paseo/.paseo` passed
typecheck, 52 unit tests, the build, and all 10 integration subtests in a disposable unprivileged
Linux container under Docker Desktop for macOS. The run exercised a real OpenCode turn, a dedicated
`opencode serve` under nono, the generated bridge loaded inside the sandbox, and denied reads and
writes outside the grants. Native macOS behavior is not verified, and only the pinned versions below
are tested. [Review round 01
evidence](plans/2026-12-06-opencode-nono-bootstrap/review-rounds/01/evidence.md) retains both this
passing run and the earlier ordinary-layout failure, where the generated bridge `package.json` was
denied with `EACCES` while the plugin still reported `running`; that failure is why `running` alone
is not proof of a working sandbox.

## Prerequisites

The plugin installs and updates nothing. Install these on the daemon host yourself:

| Component | Tested | Requirement |
|---|---|---|
| Paseo | 0.18.2 | The manifest requires `>=0.18.2`. |
| nono | 0.83.0 | Executable on the daemon `PATH`; the plugin resolves it there, so no absolute path is configured. |
| official OpenCode pack | `nolabs-ai/opencode@0.4.2` | `nono pull nolabs-ai/opencode@0.4.2` |
| OpenCode | 2.3.2 | The binary Paseo's built-in OpenCode provider launches. |

Installing the pack is trusted host setup, not sandboxed operation. `nono pull` fetches the pack,
and the pack's installation and preparation can run hooks and add OpenCode plugin/skill wiring in
user configuration. Review the upstream pack before installing it. The plugin checks that the pack
is installed and resolves; it does not perform that setup.

When a prerequisite is missing, the plugin refuses the covered launch and reports the failed check
with a corrective action. It does not download software, switch providers, widen access, or retry
unsandboxed. Automatic installation or updates remain unresolved design work; this version has no
installer.

## Build and install

Node.js and pnpm 12.26.0 are required. The repository's `pnpm-workspace.yaml` enables esbuild's
install script (`allowBuilds.esbuild: true`), which the build requires.

```sh
pnpm install
pnpm run build
paseo plugin install "$PWD/dist"
paseo plugin reload nono-paseo
paseo plugin ls
```

`pnpm run build` bundles the actual `src/index.server.ts` into `dist/index.server.ts` and copies
`dist/paseo-plugin.json`. `dist/` is generated, holds only those two files, and is the directory
Paseo installs. Rebuild before installing; the integration suite refuses an artifact older than
`src/`.

Add `--home <absolute-daemon-home>` to the `paseo plugin` commands for a non-default daemon home.

Paseo's existing controls manage the plugin after installation:

```sh
paseo plugin disable nono-paseo
paseo plugin enable nono-paseo
```

Enabling and disabling follow Paseo's reopen lifecycle: they affect agents opened after the change
and do not resandbox processes already running. `paseo plugin ls` reports status. A missing,
disabled, or failed-to-load plugin registers no enforcement hook, and `status: "running"` alone
proves neither that prerequisites are usable nor that an agent launch stayed under nono.

## Effective filesystem access

For a covered opening the plugin adds this launch prefix, where `ROOT` is the canonical workspace
scope and `BRIDGE` is the canonical generated bridge directory:

```text
<nono> run --silent --profile nolabs-ai/opencode
  --workdir ROOT --allow ROOT --allow /tmp --read BRIDGE --
```

Effective filesystem access is the union of:

- The official pack's own grants, including OpenCode configuration, data, state, cache, and TUI
  paths; `~/.claude`, `~/.codex`, and `~/.npm`; nono packages, profiles, and drafts; `~/.opencode`
  and `~/.agents`; and toolchain and cache groups.
- Recursive read/write access to `ROOT` and to all of `/tmp`.
- Read-only access to `BRIDGE`, Paseo's generated `<PASEO_HOME>/runtime/opencode` directory.

`--read` is additive and grants reads of everything currently in that generated directory,
including older bridge bundles. It adds no write access, and no whole-daemon-home, whole-`runtime`,
or `opencode-home` grant is made. Unrelated daemon-home state, denied home and sibling fixtures, and
other paths outside the effective grants stay unreadable to the sandboxed server.

The grant is also a limitation: if the bridge lies beneath the workspace, `/tmp`, or another
write-capable grant, `--read` does not remove that access. Bridge write denial is verified only for
the ordinary layout where the bridge lies outside every other grant; it is not promised for
overlapping layouts. `/tmp` and the pack's temporary paths are shared, not private to an agent, and
the workspace grant is not whole-workspace containment: Paseo host tools, provider probes, and
orchestration run outside the sandbox.

The sandboxed process can still read credentials reachable through the workspace, `/tmp`, the
pack's grants, or its inherited environment. V1 does not protect credentials.

## Daemon home and the generated bridge

The plugin reads `PASEO_HOME` only from its own trusted process environment and requires a nonempty,
absolute path. Standard CLI foreground/managed and desktop launches in Paseo 0.18.2 supply the
selected absolute home, including a custom `--home`; a nonstandard launcher must do the same. Agent
request environment and metadata cannot select this path.

The daemon home must exist and be a directory; a symlinked home is accepted. The plugin canonicalizes
the home, joins `runtime/opencode`, canonicalizes that directory, and requires it to equal the fixed
joined path. Paseo creates that directory during provider initialization; a redirect of `runtime` or
`opencode` is refused rather than granted. Missing or invalid paths refuse the launch. The plugin
never creates directories or falls back to an ancestor, `/tmp`, or an unsandboxed retry.

A whole-daemon-home grant is not required or made: the passing ordinary-layout run used exactly
`--read /home/paseo/.paseo/runtime/opencode`, and an unrelated sentinel in the daemon home stayed
denied. Moving daemon state under `/tmp` or preinstalling a managed bridge is not normal-install
acceptance; the tested arrangement is a standard Paseo launcher with the unredirected generated
subtree.

## Verification

The repository gate is `pnpm run typecheck`, `pnpm test` (unit), `pnpm run build`, and
`pnpm test:integration`. The integration suite installs the built artifact into a disposable Docker
daemon and requires the exact plugin to reach `running` through real sandboxed turns; unavailable
Docker or kernel enforcement fails the gate rather than becoming a skipped check. See
[Testing and Verification](docs/TESTING.md) for the full gate and
[Architecture](docs/ARCHITECTURE.md) for the component and trust boundaries.

Only Docker-on-macOS Linux container behavior is verified. Native macOS execution is not.

## Follow-ups

- [Codex support](https://github.com/sflandergan/nono-paseo/issues/2)
- [Claude Code support](https://github.com/sflandergan/nono-paseo/issues/9)
- [Per-project profile management](https://github.com/sflandergan/nono-paseo/issues/5)
- [Private per-agent temporary storage](https://github.com/sflandergan/nono-paseo/issues/8)
- [Paseo host-tool containment](https://github.com/sflandergan/nono-paseo/issues/4)
- [Credential protection](https://github.com/sflandergan/nono-paseo/issues/6)
- [Narrower upstream pack grants](https://github.com/sflandergan/nono-paseo/issues/7)
- [Bounded linked-worktree Git metadata access](https://github.com/sflandergan/nono-paseo/issues/3)

## Issue tracking

GitHub: https://github.com/sflandergan/nono-paseo/issues
