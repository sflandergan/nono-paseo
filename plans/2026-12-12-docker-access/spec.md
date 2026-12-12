# Docker access for sandboxed OpenCode agents

Issue: #14. Decision record: [ADR 0003](../../docs/adr/0003-docker-access-through-filtering-proxy.md).

## Goal

A sandboxed OpenCode agent can use Docker (the `docker` CLI and Testcontainers-style libraries) to
build images and run integration tests, without Docker becoming a way around the file access nono
enforces. Success: this repository's `pnpm test:integration` runs from inside a covered agent, while
`docker run -v /etc:/h …`, `--privileged`, and `docker exec` into a container the agent did not
create are refused.

## Non-goals

- Host bind mounts of any kind, including the workspace. Files enter containers through the build
  context, `docker cp`, or archive uploads, which the sandboxed client reads under nono.
- BuildKit (`/session`, `/grpc`). Only the legacy builder is supported.
- Closing the Linux raw-socket gap (see Security boundary) or any general unix-socket or network
  lockdown.
- Per-project or per-workspace enablement; Docker access is always on for covered openings.
- Restricting container network egress or published-port host interfaces.
- Remote daemons (`DOCKER_HOST` over TCP or SSH), Docker contexts other than the resolved unix
  socket, and Podman.
- `docker compose` beyond what works under these rules (no builds via BuildKit, no host binds).

## Domain language

Uses the Runtime Security glossary: **Agent**, **Sandbox**, **Docker access**, **Docker proxy**,
**Owned object**, **Host bind mount**. An *opening* is one start of an agent's harness; an agent
outlives its openings until it is archived.

## Architecture

A new capability beside profile application: `src/runtime-security/container-access/`, with tests
under `test/runtime-security/container-access/`.

| Unit | Responsibility |
|---|---|
| `docker-endpoint.ts` | Resolve the upstream daemon socket on the trusted host: the daemon's `DOCKER_HOST` when it is `unix://`, otherwise `/var/run/docker.sock`; require that it exists and is a socket. |
| `policy.ts` | Pure decision: request (method, path, query, parsed body) plus ownership lookup → allow, allow with rewrite, or deny with reason. No I/O. |
| `ownership.ts` | Host-side record of an agent's owned containers, networks, and volumes (persisted, one JSON file per agent, atomic write) and exec IDs (in memory). |
| `proxy.ts` | Per-agent HTTP server on a unix socket: parse every request on a connection, apply the policy, resolve names to full IDs, forward to upstream, record created IDs, filter listings, pipe hijacked streams only after an allowed request. |
| `container-access.ts` | Lifecycle across `agent.open.before`, `agent.close.after`, `agent.archive.after`, plugin start, and plugin cleanup. |

The Docker proxy runs inside the Paseo daemon process; no child process, container, or Docker call
is needed to start it.

**Socket location.** `<paseo-home>/nono-paseo/docker/<hash(agentId)>.sock`, in a directory created
with mode 0700. Not under `/tmp` or any sandbox-writable grant, so the sandbox cannot replace it. The
hash is short enough to keep the path under the 104-byte macOS socket path limit.

**Launch changes** (only when a Docker proxy is listening for the agent; otherwise the launch is
byte-identical to today):

- nono argument: `--allow-unix-socket <proxy socket>` (connect only).
- Request `env`: `DOCKER_HOST=unix://<proxy socket>`, `TESTCONTAINERS_RYUK_DISABLED=true`,
  `DOCKER_BUILDKIT=0`.

The grant and the environment are added together or not at all.

## Lifecycle

| Event | Docker proxy | Owned objects |
|---|---|---|
| Turn ends | keeps listening | kept |
| `agent.close.after` (close, refresh, daemon shutdown) | listener closed | kept |
| `agent.open.before` (`create`, `resume`, `refresh`, `import`; any purpose) | listening at the same per-agent socket path; stale socket file removed first | agent regains control |
| `agent.archive.after` | stopped | removed: containers force-removed, then networks, then volumes; record deleted |
| Plugin start | — | sweep: remove objects recorded for agents that are archived or no longer exist; retry failed removals |
| Plugin cleanup (disable/reload) | all listeners closed | kept |

## Request policy

Default deny. A denial returns HTTP 403 with `{"message":"nono-paseo: <reason>"}`.

**Parsing.** Checked bodies are JSON up to 1 MiB. Keys must match the reviewed field names exactly,
including case; a case-variant key, a duplicate key, or an unreviewed field in a checked object is
denied. The proxy forwards its own re-serialisation of the validated body, never the original bytes.
Versioned paths are accepted up to a pinned, reviewed API version; newer versions are denied.
Unversioned paths are forwarded as the pinned version.

**Allowed without ownership.** `GET /_ping`, `/version`, `/info`; `POST /auth`; image pull
(`POST /images/create` with `fromImage` only); image list, inspect, history, tag, remove, load, and
save; `GET /distribution/{name}/json`; legacy `POST /build` with a client-sent context, denying
`remote`, `networkmode=host`, and other host-reaching options.

**Container create** (adds the `nono-paseo.agent` label and records the new ID):

| Field | Rule |
|---|---|
| `HostConfig.Binds` | Only named volumes that are owned; any host path, relative path, or `~` path is denied. |
| `HostConfig.Mounts` | Only `volume` (owned, no `VolumeOptions.DriverConfig`) and `tmpfs`; `bind`, `npipe`, `image`, `cluster` denied. |
| `Privileged`, `CapAdd`, `Devices`, `DeviceRequests`, `DeviceCgroupRules` | Must be false or empty. |
| `SecurityOpt` | Only `no-new-privileges`. |
| `PidMode`, `IpcMode`, `UTSMode`, `UsernsMode`, `CgroupnsMode`, `NetworkMode` | `host` denied; `container:<id>` only for an owned container. |
| `VolumesFrom`, `Links` | Owned containers only. |
| `CgroupParent`, `Runtime`, `Sysctls`, `MaskedPaths`, `ReadonlyPaths` | Must be unset. |
| `Labels` | Keys starting with `nono-paseo.` denied. |

**Owned objects only.** Names and short IDs are resolved to full IDs (one upstream inspect), the
path is rewritten to the full ID, and the ID is checked against the ownership record.

- Containers: start, stop, kill, restart, pause, unpause, wait, logs, attach, inspect, top, stats,
  changes, port, resize, rename, update (resource fields only), archive GET/PUT/HEAD, remove.
- Exec: create on an owned container with `Privileged` false; start, inspect, resize on recorded
  exec IDs.
- Networks: create (bridge driver, no `ConfigFrom`/`ConfigOnly`, no reserved labels), inspect,
  connect, disconnect, remove. Connecting to and inspecting predefined networks is allowed, with
  their container listing filtered to owned containers.
- Volumes: create (`local` driver, empty `DriverOpts`), inspect, remove.

**Filtered listings.** `GET /containers/json` returns full rows for owned containers and redacted
rows (`Id`, `Names`, `Image`, `State`, `Status`, `Ports`) for others. Network and volume listings
contain only owned objects plus predefined networks. `GET /events` gains an owner-label filter.

**Always denied.** All prune endpoints, `commit`, container `export`, `images/{name}/push`,
`/session`, `/grpc`, plugins, swarm, services, nodes, tasks, secrets, configs, `system/df`, and
anything not listed above.

## Data flow

1. `agent.open.before` (covered OpenCode opening): profile application resolves scope, runtime
   directory, and git grants as today; container access resolves the upstream socket, ensures the
   agent's Docker proxy is listening, and returns the socket path; the launch gains the grant and
   environment.
2. Sandboxed client → Docker proxy socket → parse → policy → ownership resolution → forward the
   re-serialised request to the upstream socket → record created IDs → filter listings → reply.
   Hijacked streams are piped both ways after the request is allowed.
3. `agent.archive.after` → remove owned objects → delete the record.

## Error handling

| Situation | Behaviour |
|---|---|
| No usable upstream unix socket | Launch proceeds without Docker access (no grant, no env); logged once. Never refuses the launch. |
| Proxy directory or listener cannot be created | Same as above, logged as a warning. |
| Upstream unreachable at request time | 502 `nono-paseo: Docker daemon unreachable at <path>`. |
| Policy denial | 403 with the reason. |
| Malformed or oversized body | 400. |
| Ownership record unreadable | Treated as empty (fails safe); warning logged. |
| Archive cleanup failure | Logged; the object stays in the record for the plugin-start sweep. |

## Security boundary

- The Docker proxy is trusted host code with root-equivalent daemon access; the policy is the only
  barrier between Docker access and host files. `docs/ARCHITECTURE.md` records this in the process
  and trust boundary section.
- macOS: Seatbelt already denies connecting to the raw socket, so the proxy is the only path.
- Linux: nono does not mediate pathname unix-socket connects by default, so a sandbox whose user
  can reach `/var/run/docker.sock` can bypass the proxy. This gap predates the feature, is out of
  scope, and is documented in the README and ADR 0003 with a follow-up issue.
- Accepted residuals: shared image cache; redacted visibility of other containers in listings;
  containers have the same network reach as the sandbox already has, plus `host.docker.internal`.

## Testing expectations

**Unit** (`test/runtime-security/container-access/`):

- Policy, table-driven: one allowed case per allowlisted route; one denial per create rule; regression
  cases for case-variant keys (`"privileged"`), duplicate keys, a bind only in `HostConfig.Mounts`,
  volume `device`/`o=bind` driver options, unreviewed fields, and reserved labels.
- Ownership: inspect, exec, logs, archive, and remove denied on non-owned containers by full ID,
  short ID, and name; non-owned exec IDs denied; redacted listing rows.
- Proxy against a fake upstream on a temporary unix socket: upstream receives the re-serialised body;
  denied requests never reach upstream; multiple requests on one keep-alive connection are each
  checked; hijacked streams are piped only after an allowed request; upstream down yields 502.
- Ownership store: atomic write, survives restart, unreadable file treated as empty.
- Lifecycle: reopen reuses the socket path; close stops the listener and keeps objects; archive
  removes them; the plugin-start sweep retries; a stale socket file is removed.
- Launch: grant and environment appear together; without an upstream the vector is unchanged.

**Integration** (Docker, Linux): the trusted harness mounts the host Docker socket into the
disposable Paseo container (with group access for the unprivileged user) and adds the Docker CLI to
the image. Real sandboxed turns verify `docker run --rm alpine echo ok` succeeds; a host bind mount
and `--privileged` are refused with a `nono-paseo:` message; `docker exec` into a harness-started
container is refused; an owned container survives close and reopen and is gone after archive.

**Manual macOS check** (documented in `docs/TESTING.md`): in a covered agent, connecting to
`/var/run/docker.sock` directly fails with EPERM while `docker ps` works through the proxy; this
repository's `pnpm test:integration` passes from inside a covered agent.

## Rollout and migration

- Ships enabled for every covered opening; no configuration. Existing agents gain Docker access on
  their next opening.
- Containers created before this feature are not owned objects and appear only as redacted rows.
- Rollback is a revert. Leftover owned objects can be removed with
  `docker rm -f $(docker ps -aq --filter label=nono-paseo.agent)`; the ownership directory under the
  Paseo home can be deleted.
- Documentation: README (Docker access, limitations, Linux gap), `docs/ARCHITECTURE.md` ownership
  and trust boundary, `docs/features/` capability map, `docs/TESTING.md` manual check.

## Follow-up issues

- #19 Configure Docker access per project.
- #20 Support BuildKit builds.
- #21 Close the Linux raw Docker socket gap without a general unix-socket lockdown.

## Open questions

Verification items for implementation; each has a stated fallback, none changes the design:

- nono passes the request `env` to the harness unchanged. If it filters `DOCKER_HOST`, the variables
  are passed through nono's supported environment mechanism instead.
- The `docker` CLI works when the profile denies `~/.docker` (config and CLI plugins). If the CLI
  itself fails, `DOCKER_CONFIG` points at an empty plugin-owned read-only directory.
- The pinned API version is the highest version the policy is reviewed against at implementation
  time, recorded as a constant beside the policy.

## UI Design

ui-design: not-required
