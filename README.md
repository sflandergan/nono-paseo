# nono-paseo

A [Paseo](https://paseo.sh/) server plugin that runs Paseo's built-in OpenCode agents under
[nono](https://nono.sh/). macOS agents use the plugin's OpenCode Playwright profile, which extends
the official `nolabs-ai/opencode` profile so Playwright's Chromium browsers can register their Mach
services; agents on other platforms use the official profile unchanged.

## Install

```sh
paseo plugin install npm:@sflandergan/nono-paseo
```

`npm` must be on the Paseo daemon's `PATH`. Update the plugin with `paseo plugin update`.

Switching from a directory install: remove the directory-installed plugin first with
`paseo plugin remove nono-paseo`, because both installs use the same plugin id, then run the npm
install. Existing directory installs are not migrated automatically.

Paseo's existing controls manage the plugin after installation:

```sh
paseo plugin disable nono-paseo
paseo plugin enable nono-paseo
```

Enabling and disabling follow Paseo's reopen lifecycle: they affect agents opened after the change
and do not resandbox processes already running. `paseo plugin ls` reports status. A missing,
disabled, or failed-to-load plugin registers no enforcement hook, and `status: "running"` alone
proves neither that prerequisites are usable nor that an agent launch stayed under nono.

## Prerequisites

You install these host prerequisites; the plugin resolves and checks them:

- A Paseo installation that satisfies the bundled manifest's requirements.
- A `nono` executable on the Paseo daemon's `PATH`; the plugin resolves it there.
- An OpenCode binary available to Paseo's built-in OpenCode provider.
- A Docker daemon reachable at a unix socket (`DOCKER_HOST=unix://…` or `/var/run/docker.sock`).
  Optional: without a usable socket the agent still opens, just without Docker access.

The official `nolabs-ai/opencode` pack does not need a separate setup step. On the first launch of
a supported provider where the profile is missing, the plugin runs a full
`nono pull nolabs-ai/opencode` and rechecks before starting the agent. It does not update an
already installed pack.

Enabling the plugin therefore authorizes a trusted host operation: `nono pull` fetches the signed
pack, and its installation and preparation can run hooks and add OpenCode plugin/skill wiring in
user configuration. Review the upstream pack before the first launch of a supported provider. The
decision to bootstrap it automatically is recorded in
[ADR 0001](https://github.com/sflandergan/nono-paseo/blob/main/docs/adr/0001-automatic-official-pack-bootstrap.md).

A missing `nono` executable, a failed pull or recheck, or another unusable prerequisite refuses the
launch and reports the failed check with a corrective action. The plugin never installs nono or
OpenCode or retries unsandboxed.

## Building from source

For contributors building from a checkout, Node.js and pnpm are required. The repository's
`pnpm-workspace.yaml` enables esbuild's install script (`allowBuilds.esbuild: true`), which the
build requires.

```sh
pnpm install
pnpm build
paseo plugin install "$PWD/dist"
paseo plugin reload nono-paseo
paseo plugin ls
```

`pnpm build` bundles `src/index.server.ts` into `dist/index.server.ts` and copies
`dist/paseo-plugin.json`. `dist/` is generated, holds only the seven files the package contains
(entrypoint `index.server.ts`, manifest `paseo-plugin.json`, the generated `package.json`,
`OVERVIEW.md`, `README.md`, `LICENSE`, and `THIRD-PARTY-NOTICES`), and is the directory Paseo
installs. Rebuild before installing; the integration suite refuses an artifact older than `src/`.

Add `--home <absolute-paseo-home>` to the `paseo plugin` commands for a non-default Paseo home.

## Effective filesystem access

For an opening of a supported provider the plugin adds this launch prefix, where `ROOT` is the
canonical workspace scope, `OPENCODE_RUNTIME_DIRECTORY` is Paseo's canonical OpenCode runtime
directory, and `PROFILE` is the canonical
`<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json` path on macOS or
`nolabs-ai/opencode` on every other platform:

```text
<nono> run --silent --profile PROFILE
  --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY [--allow GIT_COMMON_DIRECTORY] [--read GITHUB_CLI_CONFIGURATION_DIRECTORY] [--allow DOCKER_CLIENT_CONFIGURATION_DIRECTORY] [--read-file DOCKER_CLI_PLUGIN_FILE] [--allow BUILDX_DIRECTORY] [--allow-unix-socket DOCKER_DAEMON_PROXY_SOCKET] --
```

On macOS:

- The plugin rewrites the profile file on every opening and does not grant the agent access to it.
- If the file cannot be written, the plugin logs a warning and uses `nolabs-ai/opencode`.
- Playwright must run Chromium with `--no-sandbox`, its default. The full Chrome for Testing build
  also needs `--disable-gpu` for screenshots.
- WebKit and other browsers are not covered.

Effective filesystem access is the union of:

- The official pack's own grants, including OpenCode configuration, data, state, cache, and TUI
  paths; `~/.claude`, `~/.codex`, and `~/.npm`; nono packages, profiles, and drafts; `~/.opencode`
  and `~/.agents`; and toolchain and cache groups.
- Recursive read/write access to `ROOT` and to all of `/tmp`.
- Read-only access to `OPENCODE_RUNTIME_DIRECTORY`, Paseo's
  `<PASEO_HOME>/runtime/opencode` directory.
- Read-only access to `GITHUB_CLI_CONFIGURATION_DIRECTORY`, the host directory where `gh` keeps
  its settings and account login, when it exists outside `ROOT` (see GitHub CLI below).
- For a linked-worktree workspace whose git directory links back to it, git access outside
  `ROOT`: write access to `GIT_COMMON_DIRECTORY`, which contains `GIT_DIRECTORY` under its
  `worktrees/` folder (the bracketed grant in the launch prefix). A submodule or separate git
  directory without a `commondir` file gains the single read-only `GIT_DIRECTORY` grant; a
  directory already inside `ROOT` gains none.
- When Docker access is available for the agent (see below), a connect-only grant for that agent's
  Docker daemon proxy socket, read-write access to its Docker client configuration directory and,
  when the buildx builder definition was written, its buildx directory, and read-only access to
  each linked Docker CLI plugin file. Without a usable daemon socket the prefix is exactly as shown
  without the bracketed grants.

The launch grants are additive: they never remove write access already granted by the
workspace, `/tmp`, or the pack. The `--read` grants add no write access, so write denial inside
the OpenCode runtime directory holds only when that directory lies outside every write-capable
grant; the tested ordinary layout places it outside them.

Git in a linked-worktree workspace:

- **Works:** local git writes (`add`, `commit`, branch create/switch, `stash`, `tag`, `reset`,
  `rebase`, merge) and reads (`rev-parse`, `log`, `diff`, `status`).
- **Accepted wide permission:** the agent can write the shared git configuration — the shared
  `config` (for example `core.fsmonitor`, `core.hooksPath`, aliases) and files in `hooks/` and
  `info/` — so git run later on the host in the main checkout or any sibling worktree executes
  that configuration and those hooks outside the sandbox. The sandbox grant does not stop it;
  this is the same exposure a repo-root workspace already has.
- **Accepted trade-off:** shared write access to history and the git common directory. The agent
  can create, move, or delete refs, rewrite `packed-refs`, create or corrupt objects shared with
  the main checkout and sibling worktrees, and write other worktrees' git directories — the same
  exposure a repo-root workspace already has. Sibling worktree content stays unreadable.
- **Limitations:**
  - Branch and tag deletion, `gc`, and `pack-refs` are no longer blocked by the grants but are
    not asserted by the integration suite.
  - A submodule or separate git directory outside the workspace (a git directory without a
    `commondir` file) stays read-only, so git writes there fail
    ([#31](https://github.com/sflandergan/nono-paseo/issues/31)).

The shared git configuration belongs to the repository the linked worktree belongs to and lives
outside the workspace. The sandbox grant cannot withhold it from the agent, so deny writes to it
with the harness's file-operation permissions, for example with OpenCode `edit` rules adapted from
its documented syntax. OpenCode's tools check these rules, not the sandbox, and this example has
not been exercised against a linked worktree.

```jsonc
{
  "permissions": [
    { "action": "edit", "resource": "*/.git/config", "effect": "deny" },
    { "action": "edit", "resource": "*/.git/hooks/*", "effect": "deny" },
    { "action": "edit", "resource": "*/.git/info/*", "effect": "deny" }
  ]
}
```

A normal repo-root workspace keeps broader access, because its `.git` directory already sits
inside `ROOT`.

GitHub CLI (`gh`) in a sandboxed agent:

- **Works:** read commands against your existing host login — for example `gh auth token`,
  `gh config get`, and `gh api` — including the token gh stores in the macOS keychain item gh
  itself created, with no keychain prompt. The plugin never reads, handles, logs, or writes the
  token.
- **Accepted exposure:** the agent can read your gh credential (for example with
  `gh auth token`) and act as you on GitHub within that token's scopes. This is the exposure
  Paseo has without this plugin; keeping the credential out of the sandbox is tracked separately
  ([#33](https://github.com/sflandergan/nono-paseo/issues/33)).
- **Refused by design:** commands that change the login or configuration (`gh auth login`,
  `gh auth switch`, `gh auth logout`, `gh config set`) fail with a permission error, because
  the grant is read-only.
- **Limitations:** a login stored in a Linux or WSL2 Secret Service keyring is not reachable
  from the sandbox (`hosts.yml` storage works), and a file inside the directory that is a
  symbolic link to a file outside it (for example a dotfiles-managed `hosts.yml`) is not covered
  by the grant.

The decision is recorded in
[ADR 0005](https://github.com/sflandergan/nono-paseo/blob/main/docs/adr/0005-read-only-github-cli-configuration.md).

`/tmp` and the pack's temporary paths are shared, not private to an agent. The sandbox covers the
OpenCode server process and its descendants; Paseo host tools, provider probes, and orchestration
run outside it. Credentials reachable through the workspace, `/tmp`, inherited pack grants, or the
process environment remain readable by the sandboxed server.

## Docker access

Openings of supported providers always have Docker access through a per-agent Docker daemon proxy
that runs inside the Paseo daemon process. The sandboxed agent never receives the real daemon
socket: it gets a connect-only grant for the proxy socket under `<PASEO_HOME>/nono-paseo/docker/`,
plus `DOCKER_HOST=unix://<proxy socket>`, `TESTCONTAINERS_RYUK_DISABLED=true`, and a read-write
grant for the agent's Docker client configuration directory, named by `DOCKER_CONFIG`, holding
links to the host's compose and buildx Docker CLI plugins at their real files with a read-only grant
for each linked file. When the buildx builder definition was written, the launch also grants the
buildx directory read-write and sets `BUILDX_CONFIG` and `BUILDX_BUILDER=nono-paseo`; without it,
`DOCKER_BUILDKIT=0` keeps builds on the legacy builder. The host's `~/.docker/config.json` registry
credentials remain unavailable inside the sandbox: the sandbox has no writable `~/.docker`, and
nothing under the host's `~/.docker` is granted.
The Docker daemon proxy is default-deny and checks every request body, so Docker cannot widen the
file access nono enforces:

- Works: image pull/list/inspect/tag/remove/load/save, `docker buildx build --load`, `docker build`,
  and `docker compose build` through the agent's Docker builder (including `# syntax=` Dockerfiles;
  the host's compose and buildx Docker CLI plugins are linked into the sandbox), a Compose project
  lifecycle (`up -d --wait`, `ps`, `port`, `logs`, and `down --volumes --remove-orphans`) for
  projects built only from the agent's Docker objects, the legacy `POST /build` route
  with a client-sent context, creating and operating containers the agent itself created,
  `docker exec` into those containers, copying files into and out of the agent's containers
  (`docker cp`), and networks and named volumes the agent created. Anonymous volumes become
  generated agent volumes (`nono-paseo-<hash>-anon-<n>`).
- Refused with a `nono-paseo:` error: host bind mounts outside the workspace directory, including
  `/tmp` and the Docker socket, `--privileged`, added capabilities, devices, host namespaces
  (`--network host`, `--pid host`, …), exec into containers the agent did not create, exec
  into the agent's Docker builder with `--user`/`-u`, builds from a remote context or with
  `--network host`, prune/commit/export/push operations, plugins,
  swarm/services/secrets, and the daemon's own BuildKit (`/session`, `/grpc`; use `--builder
  nono-paseo`). A test suite that mounts the Docker socket or `/tmp` is therefore refused.

### Docker workspace mounts

The agent can bind-mount its workspace directory, and files and directories inside it, with
`docker run -v`, `--mount type=bind`, Compose (including file-backed `secrets:`), and
Testcontainers. Clients need no changes. The proxy forwards each one as a mount of a per-agent
Docker volume bound to the workspace directory, so Docker refuses a symlink that leaves it.

- They need Docker 26 or newer.
- They are refused when nono does not grant the workspace directory read-write, when a path the
  profile denies lies inside it, or when either cannot be determined. The agent still opens; the
  reason is logged and given with each refusal.
- A source outside the workspace directory is refused. A missing source is created for `-v` and for
  `CreateMountpoint`. SELinux relabelling (`z`, `Z`) is refused on SELinux daemons.
- Moving or replacing the workspace directory makes Docker requests that would open it fail until
  the original directory is restored.
- Containers with a Docker workspace mount, or with volumes taken from another container, get no
  `MKNOD` capability. On Linux, a container running as root can still create root-owned and setuid
  files in the workspace.

Accepted risks (see [ADR 0008](https://github.com/sflandergan/nono-paseo/blob/main/docs/adr/0008-docker-workspace-mounts-through-volume-subpaths.md)):
a hostile agent that swaps its workspace directory with precise timing can expose another
directory; a swap left in place is not noticed when Docker restarts a container by itself; a swap
timed against the creation of a missing source can leave empty directories outside the workspace;
and containers created earlier keep their mounts when the agent is opened again and may no longer
use them.

Docker already refuses a symlink inside the workspace that leads out of it. The remaining risk is an
agent replacing the workspace directory, or a parent of a missing source, with a symlink. To make
that harder, have OpenCode ask before running `ln`. Put this rule after broader shell rules, because
the last match wins:

    { "permissions": [{ "action": "shell", "resource": "ln *", "effect": "ask" }] }

This is a hurdle, not protection: an agent can also create symlinks with `node`, `python`, `git`, or
by unpacking an archive.

Streaming and held responses (`docker logs`, `docker events`, `docker wait`, and `docker run`)
are relayed as they arrive rather than buffered.

Each agent's Docker builder is a rootless `moby/buildkit` container (pinned by digest, started with
`seccomp=unconfined` and `apparmor=unconfined` and nothing else widened) that the plugin creates when
the agent first builds, lists containers, or buildx inspects it,
stops after 15 minutes without a build, and removes when the agent is archived. It is one of the
agent's Docker objects, so builds cannot reach another agent's builds or the daemon's own BuildKit.

A Dockerfile can be `FROM` any image in the host's Docker daemon, under any name, without a
registry. The [feature map](https://github.com/sflandergan/nono-paseo/blob/main/docs/features/docker-builder.md#local-images-as-build-bases) lists the
limits.

Containers, networks, and volumes an agent creates are its agent Docker objects: the Docker daemon
proxy recognises containers and networks by full ID and volumes by name, they survive the agent
closing and reopening (the proxy keeps listening until the agent is archived), they are shown in
full only to that agent (other containers appear as reduced listing rows), and they are removed
when the agent is archived. An exec instance belongs to whoever owns its container. If no usable
daemon socket exists, or the Docker daemon proxy cannot start, the agent still opens — without
Docker access — and the reason is logged.
The decision is recorded in
[ADR 0003](https://github.com/sflandergan/nono-paseo/blob/main/docs/adr/0003-docker-access-through-filtering-proxy.md).

Limitations:

- **Linux:** nono does not mediate pathname unix-socket connects by default, so a sandbox whose
  user can reach `/var/run/docker.sock` (for example through the `docker` group) can bypass the
  proxy and reach the daemon directly. This gap predates Docker access and is out of scope. On
  macOS, Seatbelt already denies connecting to the raw daemon socket, so the proxy is the only
  path.
- There is no per-project or per-workspace switch; Docker access is always on for openings of
  supported providers (tracked in [#19](https://github.com/sflandergan/nono-paseo/issues/19)).
- Containers keep the sandbox's network reach, plus `host.docker.internal`, which on Docker
  Desktop also reaches services listening on the host's loopback interface; the image cache is
  shared between agents.

### Removing the plugin

Removing or downgrading the plugin stops the Docker daemon proxy, but containers, networks, and
volumes agents created stay in Docker. Leftover agent Docker objects carry the `nono-paseo.agent`
label and can be removed with
`docker rm -f $(docker ps -aq --filter label=nono-paseo.agent)`,
`docker network rm $(docker network ls -q --filter label=nono-paseo.agent)`, and
`docker volume rm $(docker volume ls -q --filter label=nono-paseo.agent)`; generated anonymous
volumes are named `nono-paseo-*-anon-*`. The files under
`<PASEO_HOME>/nono-paseo/docker/agents/` that keep each agent's Docker objects can then be deleted.
Containers that use a Docker workspace volume keep working after a rollback; remove that volume by
hand (`docker volume ls --filter label=nono-paseo.agent`).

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

For code changes, run `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
and `pnpm test:integration` in that order. See [Testing and Verification](https://github.com/sflandergan/nono-paseo/blob/main/docs/TESTING.md) for the
gate and test layout.

## Issues

Report bugs and request features at https://github.com/sflandergan/nono-paseo/issues.
