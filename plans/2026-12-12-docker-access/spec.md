# Docker access for sandboxed OpenCode agents

Issue: #14. Decision record: [ADR 0003](../../docs/adr/0003-docker-access-through-filtering-proxy.md).

## Goal

A sandboxed OpenCode agent can use Docker (the `docker` CLI and Testcontainers-style libraries) to
build images and run integration tests, without Docker becoming a way around the file access nono
enforces. Success: inside a covered agent, `docker run --rm alpine echo ok`, a legacy
`docker build`, and a Testcontainers-style session (pull, create with a published port, exec, logs,
copy a file in, remove) succeed, while `docker run -v /etc:/h …`, `--privileged`, and `docker exec`
into a container the agent did not create are refused.

A test suite that itself needs a host bind mount — such as this repository's
`pnpm test:integration`, which mounts the host Docker socket into its disposable container — is
refused from inside a covered agent by design.

## Non-goals

- Host bind mounts of any kind, including the workspace. Files enter containers through the build
  context, `docker cp`, or archive uploads, which the sandboxed client reads under nono. The daemon
  resolves a bind source on the host as root, so a symbolic link planted inside an allowed
  directory could redirect the mount anywhere.
- BuildKit (`/session`, `/grpc`). Only the legacy builder is supported.
- Closing the Linux raw-socket gap (see Security boundary) or any general unix-socket or network
  lockdown.
- Per-project or per-workspace enablement; Docker access is always on for covered openings.
- Restricting container network egress or published-port host interfaces.
- Remote daemons (`DOCKER_HOST` over TCP or SSH, including Docker-in-Docker over TCP), Docker
  contexts other than the resolved unix socket, and Podman. Such hosts get no Docker access and the
  logged reason names the unsupported scheme.
- `docker compose` beyond what works under these rules (no builds via BuildKit, no host binds).

## Domain language

Uses the Runtime Security glossary: **Agent**, **Sandbox**, **Docker access**, **Docker proxy**,
**Agent Docker resource**, **Host bind mount**. An *opening* is one start of an agent's harness; an
agent outlives its openings until it is archived.

An **Agent Docker resource** is a container, exec, network, or volume created through an agent's
Docker proxy; it belongs to that agent across openings until the agent is archived. This term
replaces the glossary's current "Owned object"; the glossary and ADR 0003 are updated through
`/brainstorm` before implementation starts.

## Architecture

A new capability beside profile application: `src/runtime-security/container-access/`, with tests
under `test/runtime-security/container-access/`.

| Unit | Responsibility |
|---|---|
| `docker-endpoint.ts` | Resolve the upstream daemon socket on the trusted host: the daemon's `DOCKER_HOST` when it is `unix://`, otherwise `/var/run/docker.sock`; require that it exists and is a socket; otherwise report why not. |
| Request policy (`routes.ts`, `checked-json.ts`, `docker-api-version.ts`, `references.ts`, `field-rules.ts`, `create-rules.ts`, `resource-rules.ts`, `policy.ts`) | Pure decision: request (method, path, query, parsed body), the agent's Docker resources, and the daemon's answers for referenced names → allow, allow with rewrite, deny, or not found. No I/O. |
| `agent-docker-resources.ts` | Host-side record of an agent's containers and networks (full IDs only) and volumes (names), persisted as one JSON file per agent with atomic writes, plus exec IDs in memory. |
| Docker proxy (`upstream.ts`, `reference-resolution.ts`, `proxy-responses.ts`, `proxy.ts`) | Per-agent HTTP server on a unix socket: parse every request on a connection, resolve every referenced container and network to its full ID, apply the policy, forward to upstream, record created resources, filter listings, cap the advertised API version, pipe hijacked streams only after an allowed request. |
| `container-access.ts` | Lifecycle across `agent.open.before`, `agent.archive.after`, plugin start, and plugin cleanup. |

The Docker proxy runs inside the Paseo daemon process; no child process, container, or Docker call
is needed to start it.

**Socket location.** `<paseo-home>/nono-paseo/docker/<hash(agentId)>.sock`, in a directory created
with mode 0700. Not under `/tmp` or any sandbox-writable grant, so the sandbox cannot replace it. The
hash keeps the path under the 104-byte macOS socket path limit whatever the agent ID looks like.

**Launch changes** (only when a Docker proxy is listening for the agent; otherwise the launch is
byte-identical to today):

- nono argument: `--allow-unix-socket <proxy socket>` (connect only).
- Request `env`: `DOCKER_HOST=unix://<proxy socket>`, `TESTCONTAINERS_RYUK_DISABLED=true`,
  `DOCKER_BUILDKIT=0`.

The grant and the environment are added together or not at all.

## Lifecycle

| Event | Docker proxy | Agent Docker resources |
|---|---|---|
| Turn ends | keeps listening | kept |
| Agent closed (close, refresh, daemon shutdown) | keeps listening | kept |
| `agent.open.before` (`create`, `resume`, `refresh`, `import`; any purpose) | listening at the same per-agent socket path; started if not yet listening in this plugin process, removing a stale socket file first | agent regains control |
| `agent.archive.after` | stopped | removed: containers force-removed, then networks, then volumes; record deleted |
| Plugin start (first hook of the plugin process, in the background) | — | sweep: remove resources recorded for agents that are archived or no longer exist; retry failed removals |
| Plugin cleanup (disable/reload) | all listeners closed | kept |

Paseo runs `agent.close.after` without waiting and its payload carries no session identifier, so a
late close of a previous opening cannot be told apart from a real close. The proxy therefore keeps
listening until archive or plugin cleanup; an idle socket is reachable only by that agent's sandbox
and by same-user host processes, which can already use the real daemon socket.

## Request policy

Default deny. A denial returns HTTP 403 with `{"message":"nono-paseo: <reason>"}`.

**Parsing.** Checked bodies are JSON up to 1 MiB. Keys must match the Docker API's JSON field names
exactly, including case; a case-variant key, a duplicate key, or an unreviewed field in a checked
object is denied. The proxy forwards its own re-serialisation of the validated body, never the
original bytes. Path segments are percent-decoded once; a decoded segment containing `/`, `\`, NUL,
`.`, or `..` is refused.

**API versions.** The reviewed version is the highest Docker API version the policy is reviewed
against. Versioned paths newer than it are denied; versioned paths at or below it are forwarded at
the client's version. Unversioned paths are forwarded at the lower of the reviewed version and the
daemon's maximum version, read once per proxy from the daemon's `/_ping`. Responses to `/_ping`
advertise that same lower version in `Api-Version` and `Builder-Version: 1`; `/version` responses
carry it in `ApiVersion`. Clients that negotiate therefore never ask for a version the proxy would
deny or the daemon would reject.

**Allowed without ownership.** `GET`/`HEAD /_ping`, `GET /version`, `GET /info`; `POST /auth`;
image pull (`POST /images/create` with only `fromImage`, `tag`, and `platform`); image list,
inspect, history, tag, remove, load, and save; `GET /distribution/{name}/json`; legacy
`POST /build` with a client-sent context. A build is refused when it sets `remote` or
`networkmode=host`; any other `networkmode` must be `default`, `bridge`, `none`, or one of the
agent's networks. Other build options pass: the legacy builder cannot mount host paths, so they do
not reach host files.

**References.** Every container or network a request names — in its path or in its body — is
resolved through one upstream inspect to its full ID, and the ownership check uses that ID. A name
is never trusted, because a name can be reused after the container it named is removed or renamed.
The forwarded request carries the full IDs. A reference the daemon does not know returns 404.
Volumes have no IDs and are checked by name.

**Container create** (adds the `nono-paseo.agent` label and records the new ID):

| Field | Rule |
|---|---|
| `HostConfig.Binds` | Only the agent's named volumes; a bare container path (anonymous volume) is rewritten to a generated agent volume; any host path, relative path, or `~` path is denied. |
| `Volumes` (anonymous volumes) | Rewritten to generated agent volumes in `HostConfig.Binds`. |
| `HostConfig.Mounts` | Only `volume` (the agent's, or anonymous and rewritten; no `VolumeOptions.DriverConfig` or `Subpath`) and `tmpfs`; `bind`, `npipe`, `image`, `cluster` denied. |
| `Privileged`, `CapAdd`, `Devices`, `DeviceRequests`, `DeviceCgroupRules`, `Annotations` | Must be false or empty. |
| `SecurityOpt` | Only `no-new-privileges`. |
| `PidMode`, `IpcMode`, `UTSMode`, `UsernsMode`, `CgroupnsMode`, `NetworkMode` | `host` denied; `container:<ref>` only for the agent's containers; `NetworkMode` otherwise `default`, `bridge`, `none`, or one of the agent's networks. |
| `VolumesFrom`, `Links`, endpoint `Links` | The agent's containers only. |
| `NetworkingConfig.EndpointsConfig` | Keys are `default`, `bridge`, `none`, or the agent's networks. |
| `LogConfig.Type` | Empty, `json-file`, `local`, or `none`. |
| `CgroupParent`, `Cgroup`, `Runtime`, `Isolation`, `Sysctls`, `StorageOpt`, `MaskedPaths`, `ReadonlyPaths`, `ContainerIDFile` | Must be unset or empty. |
| `Labels` | Keys starting with `nono-paseo.` denied. |

Generated agent volumes are named `nono-paseo-<hash(agentId)>-anon-<n>` and recorded once the create
succeeds.

**Agent Docker resources only.**

- Containers: start, stop, kill, restart, pause, unpause, wait, logs, attach, inspect, top, stats,
  changes, resize, rename, update (`POST /containers/{id}/update`, resource fields and restart
  policy only), archive GET/PUT/HEAD, remove. (`docker port` reads the container inspect.)
- Exec: create on the agent's container with `Privileged` false; start, inspect, resize on recorded
  exec IDs.
- Networks: create (bridge driver, no `ConfigFrom`/`ConfigOnly`/`Ingress`, no driver options except
  MTU, no reserved labels), inspect, connect, disconnect, remove. Connecting to and inspecting the
  predefined `bridge` and `none` networks is allowed; inspecting predefined networks returns their
  container listing filtered to the agent's containers. `host` is refused.
- Volumes: create (`local` driver, empty `DriverOpts`), inspect, remove.

**Filtered listings.** `GET /containers/json` returns full rows for the agent's containers and
redacted rows (`Id`, `Names`, `Image`, `State`, `Status`, `Ports`) for others. Network and volume
listings contain only the agent's resources plus predefined networks. `GET /events` gains an
owner-label filter.

**Always denied.** All prune endpoints, `commit`, container `export`, `images/{name}/push`,
`/session`, `/grpc`, plugins, swarm, services, nodes, tasks, secrets, configs, `system/df`, and
anything not listed above.

## Data flow

1. `agent.open.before` (covered OpenCode opening): container access resolves the upstream socket and
   ensures the agent's Docker proxy is listening; profile application resolves scope, runtime
   directory, and git grants as today and adds the socket grant and environment.
2. Sandboxed client → Docker proxy socket → parse → resolve referenced containers and networks
   upstream → policy → forward the re-serialised request to the upstream socket → record created
   resources → filter listings and cap the advertised version → reply. Hijacked streams are piped
   both ways after the request is allowed.
3. `agent.archive.after` → stop the proxy → remove the agent's Docker resources → delete the record.

## Error handling

| Situation | Behaviour |
|---|---|
| No usable upstream unix socket | Launch proceeds without Docker access (no grant, no env); the reason is logged once. Never refuses the launch. |
| Proxy directory or listener cannot be created | Same as above, logged as a warning. |
| Upstream unreachable at request time | 502 `nono-paseo: Docker daemon unreachable at <path>`. |
| Policy denial | 403 with the reason. |
| Referenced container or network unknown to the daemon | 404 with `nono-paseo: no such container/network: <ref>`. |
| Malformed or oversized body | 400. |
| Agent Docker resource record unreadable | Treated as empty (fails safe); warning logged. |
| Record cannot be saved | The resource stays recorded in memory for this process; warning logged; the Paseo daemon keeps running. |
| Archive cleanup failure | Logged; the resource stays in the record for the plugin-start sweep. |

## Security boundary

- The Docker proxy is trusted host code with root-equivalent daemon access; the policy is the only
  barrier between Docker access and host files. `docs/ARCHITECTURE.md` records this in the process
  and trust boundary section.
- macOS: Seatbelt already denies connecting to the raw socket, so the proxy is the only path.
- Linux: nono does not mediate pathname unix-socket connects by default, so a sandbox whose user
  can reach `/var/run/docker.sock` can bypass the proxy. This gap predates the feature, is out of
  scope, and is documented in the README and ADR 0003 with a follow-up issue.
- Accepted residuals: shared image cache; redacted visibility of other containers in listings;
  containers have the same network reach as the sandbox already has, plus `host.docker.internal`,
  which on Docker Desktop also reaches services listening on the host's loopback interface; no
  further network lockdown is part of this feature.

## Testing expectations

**Unit** (`test/runtime-security/container-access/`):

- Policy, table-driven: one allowed case per allowlisted route; one denial per create rule; regression
  cases for case-variant keys (`"privileged"`), duplicate keys, a bind only in `HostConfig.Mounts`,
  volume `device`/`o=bind` driver options, unreviewed fields, reserved labels, encoded path
  separators, and a reused container name that now resolves to another container.
- Real client requests: the request bodies Docker CLI 29 sends for container create, exec create and
  start, network create and connect, and volume create are allowed unchanged in meaning.
- Ownership: inspect, exec, logs, archive, and remove denied on other containers by full ID, short
  ID, and name; unrecorded exec IDs denied; redacted listing rows.
- Proxy against a fake upstream on a temporary unix socket: upstream receives the re-serialised body
  with full IDs; denied requests never reach upstream; multiple requests on one connection are each
  checked; interactive streams are piped only after an allowed request; the advertised API version is
  capped; upstream down yields 502.
- Agent Docker resource record: atomic write, survives restart, unreadable file treated as empty, a
  failed save neither throws out of the daemon nor blocks later saves.
- Lifecycle: reopen reuses the socket path; close keeps the listener and the resources; archive
  removes them; the plugin-start sweep retries; a stale socket file is removed.
- Launch: grant and environment appear together; without an upstream the vector is unchanged.

**Integration** (Docker, Linux): the trusted harness mounts the host Docker socket into the
disposable Paseo container (with group access for the unprivileged user) and adds the Docker CLI to
the image. Real sandboxed turns verify `docker run --rm alpine echo ok` succeeds; a network and a
named volume created by the agent can be used by its container; a host bind mount and
`--privileged` are refused with a `nono-paseo:` message; `docker exec` into a harness-started
container is refused; an agent container survives reopen and is gone after archive.

**Manual macOS check** (documented in `docs/TESTING.md`): in a covered agent, connecting to
`/var/run/docker.sock` directly fails while `docker ps` works through the proxy, and a
Testcontainers-style session (pull, create with a published port, exec, logs, copy a file in,
remove) succeeds.

## Rollout and migration

- Ships enabled for every covered opening; no configuration. Existing agents gain Docker access on
  their next opening.
- Containers created before this feature are not agent Docker resources and appear only as redacted
  rows.
- Rollback is a revert. Leftover agent Docker resources can be removed with
  `docker rm -f $(docker ps -aq --filter label=nono-paseo.agent)` (generated volumes carry the
  `nono-paseo-` prefix); the record directory under the Paseo home can be deleted.
- Documentation: README (Docker access, limitations, Linux gap), `docs/ARCHITECTURE.md` ownership
  and trust boundary, `docs/features/` capability map, `docs/TESTING.md` manual check.

## Follow-up issues

- #19 Configure Docker access per project.
- #20 Support BuildKit builds.
- #21 Close the Linux raw Docker socket gap without a general unix-socket lockdown.

## Implementation verification items

Each has a stated fallback in the plan; none changes the design:

- nono passes the request `env` to the harness unchanged (verified by the integration turn).
- The `docker` CLI works when the profile denies `~/.docker`; otherwise `DOCKER_CONFIG` points at an
  empty plugin-owned read-only directory.
- The reviewed API version is 1.56, re-checked against the development host when the constant is
  introduced.
- `context.paseo.agents.ref(id).refresh()` resolves to `null` for an agent Paseo no longer knows;
  otherwise the sweep treats the SDK's not-found error as a missing agent.
- A hook context's `paseo` API stays usable after the hook returns, so the sweep can run in the
  background; otherwise the sweep is awaited inside the hook that starts it.

## UI Design

ui-design: not-required
