# nono-paseo

A [Paseo](https://paseo.sh/) server plugin that runs Paseo's built-in OpenCode agents under
[nono](https://nono.sh/) and its official `nolabs-ai/opencode` profile.

## Prerequisites

You install these host prerequisites; the plugin resolves and checks them:

- A Paseo installation that satisfies the bundled manifest's requirements.
- A `nono` executable on the Paseo daemon's `PATH`; the plugin resolves it there.
- An OpenCode binary available to Paseo's built-in OpenCode provider.

The official `nolabs-ai/opencode` pack does not need a separate setup step. On the first covered
OpenCode launch where the profile is missing, the plugin runs a full
`nono pull nolabs-ai/opencode` and rechecks before starting the agent. It does not update an
already installed pack.

Enabling the plugin therefore authorizes a trusted host operation: `nono pull` fetches the signed
pack, and its installation and preparation can run hooks and add OpenCode plugin/skill wiring in
user configuration. Review the upstream pack before the first covered launch. The decision to
bootstrap it automatically is recorded in
[ADR 0001](docs/adr/0001-automatic-official-pack-bootstrap.md).

A missing `nono` executable, a failed pull or recheck, or another unusable prerequisite refuses the
covered launch and reports the failed check with a corrective action. The plugin never installs
nono or OpenCode or retries unsandboxed.

## Build and install

Node.js and pnpm are required. The repository's `pnpm-workspace.yaml` enables esbuild's install
script (`allowBuilds.esbuild: true`), which the build requires.

```sh
pnpm install
pnpm build
paseo plugin install "$PWD/dist"
paseo plugin reload nono-paseo
paseo plugin ls
```

`pnpm build` bundles `src/index.server.ts` into `dist/index.server.ts` and copies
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
scope and `OPENCODE_RUNTIME_DIRECTORY` is Paseo's canonical OpenCode runtime directory:

```text
<nono> run --silent --profile nolabs-ai/opencode
  --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY [--read GIT_DIRECTORY --read GIT_COMMON_DIRECTORY] --
```

Effective filesystem access is the union of:

- The official pack's own grants, including OpenCode configuration, data, state, cache, and TUI
  paths; `~/.claude`, `~/.codex`, and `~/.npm`; nono packages, profiles, and drafts; `~/.opencode`
  and `~/.agents`; and toolchain and cache groups.
- Recursive read/write access to `ROOT` and to all of `/tmp`.
- Read-only access to `OPENCODE_RUNTIME_DIRECTORY`, Paseo's
  `<PASEO_HOME>/runtime/opencode` directory.
- For a linked-worktree workspace whose git directory names it as owner, read-only access to
  `GIT_DIRECTORY` and `GIT_COMMON_DIRECTORY`, its git directory and git common directory outside
  `ROOT` (the bracketed grants in the launch prefix). A git directory without a `commondir` file
  gains the single `GIT_DIRECTORY` grant; a directory already inside `ROOT` gains none.

The read-only launch grants are additive. They add no write access and do not remove write access
already granted by the workspace, `/tmp`, or the pack. Write denial inside the OpenCode runtime
directory therefore holds only when that directory lies outside every write-capable grant; the
tested ordinary layout places it outside them. The same holds for `GIT_DIRECTORY` and
`GIT_COMMON_DIRECTORY`: they are never covered by a write grant added for git access.

Git write operations (`add`, `commit`, checkout, stash, …) stay denied inside the sandbox for a
linked-worktree workspace, because its git directory and git common directory are granted read-only; read operations such as
`rev-parse`, `log`, and `diff` work. `git status` also succeeds under the read-only grants. A
normal repo-root workspace keeps today's broader access, because its `.git` directory already sits
inside `ROOT`.

`/tmp` and the pack's temporary paths are shared, not private to an agent. The sandbox covers the
OpenCode server process and its descendants; Paseo host tools, provider probes, and orchestration
run outside it. Credentials reachable through the workspace, `/tmp`, inherited pack grants, or the
process environment remain readable by the sandboxed server.

## Paseo home and the OpenCode runtime directory

The plugin reads `PASEO_HOME` only from its own trusted process environment and requires a nonempty,
absolute path. Standard Paseo launchers supply the selected absolute home, including a custom
`--home`; a nonstandard launcher must do the same. Agent request environment and metadata cannot
select this path.

The Paseo home must exist and be a directory; a symlinked home is accepted. The plugin canonicalizes
the home, joins `runtime/opencode`, canonicalizes that directory, and requires it to equal the fixed
joined path. Paseo creates that directory during provider initialization; a redirect of `runtime` or
`opencode` is refused rather than granted. Missing or invalid paths refuse the launch.

## Compatibility with other plugins

A Paseo agent process can sit behind only one launch wrap. The plugin supplies nono's launch prefix
through the `wrap` field of `agent.open.before`, so it cannot be combined with another plugin that
wraps the built-in `opencode` provider's launch, such as another sandbox, container runner, or
tracing launcher. Opening an OpenCode agent fails when such a plugin supplies a different `wrap`,
whichever hook runs first:

- If the other plugin's hook runs earlier, this plugin refuses the opening rather than replace the
  other wrap or run without nono.
- If it runs later, Paseo fails the opening because a later hook may not change an existing wrap.

An identical wrap is accepted. Plugins that do not set `wrap` for `opencode` are unaffected. To use
such a plugin, disable one of the two and reopen the agent.

## Verification

For code changes, run `pnpm run typecheck`, `pnpm test`, `pnpm build`, and
`pnpm test:integration` in that order. See [Testing and Verification](docs/TESTING.md) for the gate
and test layout.

## Issues

Report bugs and request features at https://github.com/sflandergan/nono-paseo/issues.
