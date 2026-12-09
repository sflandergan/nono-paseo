# nono-paseo

A [Paseo](https://paseo.sh/) server plugin that runs Paseo's built-in OpenCode agents under
[nono](https://nono.sh/) and its official `nolabs-ai/opencode` profile.

## Prerequisites

All prerequisites are host-provided and installed by you; the plugin only checks them:

- A Paseo installation that satisfies the bundled manifest's requirements.
- A `nono` executable on the Paseo daemon's `PATH`; the plugin resolves it there.
- The official OpenCode pack: `nono pull nolabs-ai/opencode`.
- An OpenCode binary available to Paseo's built-in OpenCode provider.

Installing the pack is trusted host setup, not sandboxed operation. `nono pull` fetches the pack, and
the pack's installation and preparation can run hooks and add OpenCode plugin/skill wiring in user
configuration. Review the upstream pack before installing it. The plugin only checks that the pack
is installed and resolves.

When a prerequisite is missing, the plugin refuses the covered launch and reports the failed check
with a corrective action rather than downloading software, switching providers, widening access, or
retrying unsandboxed.

## Build and install

Node.js and pnpm are required. The repository's `pnpm-workspace.yaml` enables esbuild's install
script (`allowBuilds.esbuild: true`), which the build requires.

```sh
pnpm install
pnpm run build
paseo plugin install "$PWD/dist"
paseo plugin reload nono-paseo
paseo plugin ls
```

`pnpm run build` bundles `src/index.server.ts` into `dist/index.server.ts` and copies
`dist/paseo-plugin.json`. `dist/` is generated, holds only those two files, and is the directory
Paseo installs. Rebuild before installing; the integration suite refuses an artifact older than
`src/`.

Add `--home <absolute-paseo-home>` to the `paseo plugin` commands for a non-default Paseo home.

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
scope and `GENERATED_RUNTIME_DIRECTORY` is Paseo's canonical generated OpenCode runtime directory:

```text
<nono> run --silent --profile nolabs-ai/opencode
  --workdir ROOT --allow ROOT --allow /tmp --read GENERATED_RUNTIME_DIRECTORY --
```

Effective filesystem access is the union of:

- The official pack's own grants, including OpenCode configuration, data, state, cache, and TUI
  paths; `~/.claude`, `~/.codex`, and `~/.npm`; nono packages, profiles, and drafts; `~/.opencode`
  and `~/.agents`; and toolchain and cache groups.
- Recursive read/write access to `ROOT` and to all of `/tmp`.
- Read-only access to `GENERATED_RUNTIME_DIRECTORY`, Paseo's generated
  `<PASEO_HOME>/runtime/opencode` directory.

The read-only launch grant is additive. It adds no write access and does not remove write access
already granted by the workspace, `/tmp`, or the pack. Write denial inside the generated runtime
directory therefore holds only when that directory lies outside every write-capable grant; the
tested ordinary layout places it outside them. No whole-Paseo-home, whole-`runtime`, or
`opencode-home` grant is made.

`/tmp` and the pack's temporary paths are shared, not private to an agent. The sandbox covers the
OpenCode server process and its descendants; Paseo host tools, provider probes, and orchestration
run outside it. Credentials reachable through the workspace, `/tmp`, inherited pack grants, or the
process environment remain readable by the sandboxed server.

## Paseo home and the generated OpenCode runtime directory

The plugin reads `PASEO_HOME` only from its own trusted process environment and requires a nonempty,
absolute path. Standard Paseo launchers supply the selected absolute home, including a custom
`--home`; a nonstandard launcher must do the same. Agent request environment and metadata cannot
select this path.

The Paseo home must exist and be a directory; a symlinked home is accepted. The plugin canonicalizes
the home, joins `runtime/opencode`, canonicalizes that directory, and requires it to equal the fixed
joined path. Paseo creates that directory during provider initialization; a redirect of `runtime` or
`opencode` is refused rather than granted. Missing or invalid paths refuse the launch. The plugin
never creates directories or falls back to an ancestor, `/tmp`, or an unsandboxed retry.

## Verification

The repository gate runs `pnpm run typecheck`, `pnpm test`, `pnpm run build`, and
`pnpm test:integration` in that order. The integration gate installs the built artifact into a
disposable Docker daemon, requires the exact plugin to report `running` after reload and in the
listing, and exercises a real sandboxed OpenCode turn against that daemon; unavailable Docker or
kernel enforcement fails the gate rather than becoming a skipped check. See [Testing and
Verification](docs/TESTING.md) for the gate and [review round 02
evidence](plans/2026-12-06-opencode-nono-bootstrap/review-rounds/02/evidence.md) for the dated
compatibility record. Only Docker-on-macOS Linux container behavior is verified; native macOS
execution is not.

## Issues

Report bugs and request features at https://github.com/sflandergan/nono-paseo/issues.
