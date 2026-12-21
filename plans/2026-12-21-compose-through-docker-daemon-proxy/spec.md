# Docker Compose through the Docker daemon proxy

- Issues: [#40](https://github.com/sflandergan/nono-paseo/issues/40) — compose lifecycle endpoint
  support is unverified/undocumented; [#36](https://github.com/sflandergan/nono-paseo/issues/36) —
  per-agent `DOCKER_CONFIG` has no `cli-plugins`;
  [#37](https://github.com/sflandergan/nono-paseo/issues/37) — sandbox denies reading
  `~/.docker/cli-plugins`; [#38](https://github.com/sflandergan/nono-paseo/issues/38) —
  `DOCKER_CONFIG` and `BUILDX_CONFIG` alias the same directory
- Date: 2026-12-21
- Status: Draft for review
- Decision record: [ADR 0007](../../docs/adr/0007-docker-cli-plugins-through-per-agent-client-configuration.md)

## Goal

A sandboxed agent of a supported provider can run `docker compose up -d --wait`, `ps`, `port`,
`logs`, `build`, and `down --volumes --remove-orphans` for a compose project built only from its
own Agent Docker objects, on any host where the host's Docker CLI finds the compose and buildx
Docker CLI plugins (Docker Desktop on macOS, Homebrew with `cliPluginsExtraDirs`, Linux system
plugin directories). The supported compose boundary is verified by the Docker integration suite and
documented in the Docker access feature map.

## Background and evidence

- **Plugin discovery (#36, #37, #38).** When the buildx builder definition exists, the launch sets
  `DOCKER_CONFIG` and `BUILDX_CONFIG` to the same per-agent `buildx/` directory
  (`src/runtime-security/profile-application/apply-profile.ts`, `dockerEnvironmentFor`). That
  directory has no `cli-plugins/`, so the Docker CLI no longer searches `~/.docker/cli-plugins`;
  without the override the nono profile denies reading `~/.docker/cli-plugins` anyway. On macOS
  Docker Desktop, where the plugins are symlinks in `~/.docker/cli-plugins` to
  `/Applications/Docker.app/Contents/Resources/cli-plugins/`, both `docker compose` and
  `docker buildx` are "unknown command" inside the sandbox, so the BuildKit path of ADR 0004 is
  unreachable there too. The integration suite passes only because its image installs the plugins
  in `/usr/local/lib/docker/cli-plugins`, a Linux system directory the profile can read.
- **Host discovery.** `docker info --format '{{json .ClientInfo.Plugins}}'` reports each Docker
  CLI plugin's name, path, and any error exactly as the host CLI resolves it, including
  `cliPluginsExtraDirs` from the host's own configuration (measured ≈0.5 s on a Docker Desktop
  host). nono offers `--read-file <FILE>` for a read-only single-file grant.
- **Compose endpoints (#40).** Reading the Docker request policy against what compose sends:
  - Allowed today: container/network/volume listing with label `filters`; bridge network create
    with labels; container create with `Healthcheck`, `PortBindings`, `RestartPolicy`, endpoint
    `Aliases`/`DNSNames`, named-volume `Binds`/`Mounts`; start/stop/kill/wait/remove, inspect
    (healthcheck polling for `--wait`, `port`), logs, attach, events (owner-label filtered);
    network inspect of a missing network answers 404 so compose creates it.
  - Broken: `GET /volumes/{name}` for a volume that does not exist answers **403** "does not belong
    to this agent" (`decideVolumeOperation` in
    `src/runtime-security/docker-access/request-policy/route-policies/volume-route-policies.ts`).
    Compose creates a named volume only after a not-found inspect, so `up` fails for any project
    with a named volume.
  - Refused by design (ADR 0003): host bind mounts, including compose's file-backed `secrets:`
    and `configs:` (compose bind-mounts them); `privileged`, `cap_add`, `devices`, `sysctls`,
    host networking and namespaces; volume `driver_opts`; non-bridge network drivers.
- **Consumer evidence.** The sister repository's stack uses file-backed `secrets:` in its base
  compose file and bind-mounted certificates in its overlays, so it stays blocked by the bind-mount
  refusal until #24 lands, independent of this spec.

## Non-goals

- Host bind mounts of any kind, including compose file-backed `secrets:`/`configs:` (#24).
- Exposing Docker CLI plugins other than compose and buildx (scout, desktop, ai, …).
- Granting any read access under the host's `~/.docker`; the host's client configuration and
  registry credentials stay unavailable inside the sandbox (ADR 0004 consequence unchanged).
- Widening the Docker request policy beyond fitting an existing route to what compose actually
  sends. Any widening found during implementation (for example a new accepted body field such as
  `CheckDuplicate`) is brought back to the user before it is added.
- A TCP `DOCKER_HOST` (#23) or per-project Docker access configuration (#19).

## Architecture

Three changes inside the Docker access area, following the existing structure under
`src/runtime-security/docker-access/`; no new bounded context.

### 1. Docker client configuration directory (#36, #38)

- Each launch with Docker access gets a **Docker client configuration directory** at
  `<PASEO_HOME>/nono-paseo/docker/agents/<agent path key>/docker-config/`, beside `buildx/` and
  the agent's Docker objects file.
- The launch deletes and recreates it (mode `0700`), so anything the agent wrote there in an
  earlier opening (for example a sandboxed `docker login`) is discarded. Archiving the agent
  removes it, alongside the buildx directory.
- The launch grants it read-write (`--allow`) and sets `DOCKER_CONFIG` to it whenever it was
  created, independent of the buildx builder definition.
- `BUILDX_CONFIG` and `BUILDX_BUILDER` keep pointing at `buildx/` and are set only when the buildx
  builder definition was written; without it the launch keeps `DOCKER_BUILDKIT=0`.

### 2. Docker CLI plugin links (#36, #37)

- While preparing the directory, the plugin runs the host's `docker info` (found on the Paseo
  daemon's `PATH`, with the daemon's environment as-is and only `DOCKER_HOST` pinned to the real
  daemon socket, as `docker buildx create` already does) to list the host CLI's Docker CLI plugins
  as JSON (`--format '{{json .ClientInfo.Plugins}}'`).
- For exactly `compose` and `buildx`, it resolves each reported path to its real path and creates
  the symlink `docker-config/cli-plugins/docker-<name>` → that real path. Plugins reported with an
  error, missing plugins, and every other plugin are not linked.
- The launch adds `--read-file <real path>` for each linked binary. The real path is read-only in
  the sandbox; the agent may replace or delete its own links (it can already run any binary it
  writes into its workspace) but cannot write the host binary.
- **Invariant:** host-side code never runs the Docker CLI with a per-agent `DOCKER_CONFIG`; the
  host-side `docker info` and `docker buildx create` use the host's own configuration. A tampered
  link therefore never executes outside the sandbox.
- Discovery runs concurrently with writing the buildx builder definition, within the existing
  hook deadline.
- #37 is closed by this documented in-sandbox plugin location rather than by granting
  `~/.docker/cli-plugins`.

### 3. Volume inspect and remove answers (#40)

- The `volume-inspect` and `volume-remove` route policies declare the volume name in their path as
  a looked-up volume name (the mechanism `volume-create` already uses), and decide:
  - the agent's volume → allow (unchanged);
  - no volume of that name exists → deny **not-found** (404) `no such volume: <name>`;
  - the volume exists but is not the agent's → deny forbidden (403) "does not belong to this
    agent" (unchanged).
- This matches how container and network references already answer and lets compose create named
  volumes. It discloses nothing new: volume create already refuses an existing name that is not the
  agent's.

## Data flow

```text
agent.open.before → Docker access
  ├─ open or reuse the agent's Docker daemon proxy                       (unchanged)
  ├─ write the buildx builder definition → buildx/       (unchanged; failure → legacy builder)
  └─ prepare the Docker client configuration directory → docker-config/   (concurrently)
       host `docker info` → paths of compose, buildx → real paths → cli-plugins/ symlinks
→ profile application
  grants:  --allow docker-config/  --read-file <each linked real path>
           [--allow buildx/]  --allow-unix-socket <proxy socket>
  env:     DOCKER_HOST, DOCKER_CONFIG=docker-config/
           [BUILDX_CONFIG=buildx/, BUILDX_BUILDER=nono-paseo] | [DOCKER_BUILDKIT=0]

sandboxed `docker compose up -d --wait`
  → $DOCKER_CONFIG/cli-plugins/docker-compose → Docker daemon proxy
  → list/create network and volumes (404 → create) → create/start containers
  → poll container inspect until healthy
```

## Error handling

No failure refuses a launch (existing rule). Every warning is prefixed `nono-paseo:`.

| Failure | Result |
|---|---|
| `docker info` fails or times out; compose/buildx missing or reported with an error | Directory still created, `DOCKER_CONFIG` still set; the affected link(s) are skipped and a warning names them. On Linux the CLI may still find plugins in readable system directories. |
| Creating the Docker client configuration directory fails | No `DOCKER_CONFIG`, no grant for it, no plugin grants; warning logged; the launch proceeds as it did before this change. |
| A linked real path disappears between launch and use (e.g. Docker Desktop update) | The sandboxed CLI reports the plugin as unavailable; the next opening relinks. |

## Domain language

New glossary terms in `docs/contexts/runtime-security/CONTEXT.md` (added with this spec):

- **Docker CLI plugin** — a host binary such as `docker-compose` or `docker-buildx` that the Docker
  CLI runs as a subcommand. _Avoid_: plugin (alone), CLI extension.
- **Docker client configuration directory** — the per-agent directory the sandboxed Docker CLI uses
  as its configuration, holding links to the host's compose and buildx Docker CLI plugins; not the
  host's `~/.docker`. _Avoid_: docker config, buildx directory.

The spec uses **Docker daemon proxy** (not "Docker proxy") throughout.

## Testing expectations

TDD for behavior changes; test at the lowest layer that observes the behavior.

### Unit tests (`test/runtime-security/`)

- Listing the host CLI's Docker CLI plugins (through a fake `docker`): selects compose and buildx,
  ignores other plugins and entries reported with an error, tolerates empty output, rejects output
  that is not JSON.
- Preparing the directory against a fake host plugin directory whose entries are themselves
  symlinks: links point at the real paths; a missing plugin produces no link and a warning; the
  directory is recreated on every launch and removed on archive; a directory that cannot be
  created yields no Docker client configuration and a warning.
- Launch arguments and environment: `DOCKER_CONFIG` differs from `BUILDX_CONFIG`; `DOCKER_CONFIG`
  is present without a buildx builder definition; one `--read-file` per linked real path; no
  `DOCKER_CONFIG` when the directory could not be created.
- Volume inspect and remove: own volume allowed; missing volume 404 `no such volume`; another
  owner's existing volume 403.

### Docker integration suite (`test/integration/`)

- **Image change:** the integration image installs the Docker CLI plugins only in a host plugin
  directory the sandbox cannot read (the Linux default `/usr/local/libexec/docker/cli-plugins`)
  instead of `/usr/local/lib/docker/cli-plugins`, so sandboxed compose and buildx work only through
  the links. A sandboxed turn first asserts that the sandbox cannot read that directory, so the
  scenarios cannot pass without the links; if the sandbox can read it, implementation stops and
  the choice returns to the user. The existing `docker compose build` and buildx scenarios then
  prove the links.
- **`docker-access` scenario:** the environment check expects `DOCKER_CONFIG` to be the Docker
  client configuration directory, distinct from `BUILDX_CONFIG`.
- **Link integrity:** a sandboxed turn tries to write through `$DOCKER_CONFIG/cli-plugins/docker-compose`
  and to the link's real path; both fail and the host binary is unchanged.
- **New `docker-compose` scenario:** a sandboxed agent writes a compose project with no host paths:
  an `alpine:3.20` service with a named volume and a healthcheck, and a second service with
  `depends_on: condition: service_healthy` that publishes `127.0.0.1:0:<port>`, on the default
  project network. It runs `up -d --wait --wait-timeout 60`, `ps --status running`, `port`,
  `logs`, and `down --volumes --remove-orphans`; the host daemon then has no container, network, or
  volume of the project. A second project with a file-backed `secrets:` entry fails `up` with the
  `nono-paseo:` host bind mount refusal.

### Manual acceptance (not covered by CI)

On macOS with Docker Desktop, in a sandboxed OpenCode turn: `docker compose version` and
`docker buildx version` succeed, and the new scenario's compose project comes up and down. This
covers whether nono's `--read-file` grant lets a plugin under `/Applications/Docker.app` execute.

### Gate

`pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
`pnpm test:integration` (see `docs/TESTING.md`).

## Rollout and migration

- No state migration. Existing agents get `docker-config/` at their next opening; their `buildx/`
  directory and Agent Docker objects file are unchanged. Archive removes both directories.
- Agents opened before the change keep their old environment until reopened (Paseo owns
  reopening).
- Docs updated by the implementation: the Docker access feature map (compose support boundary,
  Docker client configuration directory, plugin links), `docs/ARCHITECTURE.md` ownership line
  (preparing the Docker client configuration directory), and `docs/TESTING.md` (plugin location in
  the integration image).
- Rollback: revert the change. Leftover `docker-config/` directories are then unused and are not
  removed on archive; they hold only links and agent-written client state.

## Risks

- **Executing a read-only file grant.** Whether nono's `--read-file` permits executing the linked
  binary (Landlock `EXECUTE` on Linux, Seatbelt `process-exec` on macOS) is unverified. The
  integration suite settles Linux and the manual check settles macOS. If either denies execution,
  implementation stops and the grant choice returns to the user; no broader grant is substituted
  silently.
- **Further compose denials.** Compose may send requests the code reading did not predict (for
  example an image inspect with `platform`). Fixes that only fit an existing route to compose's
  requests are in scope; anything that widens the policy returns to the user.

## UI Design

ui-design: not-required
