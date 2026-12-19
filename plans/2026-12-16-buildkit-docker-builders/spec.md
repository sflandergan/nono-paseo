# BuildKit builds through per-agent Docker builders

Issue: #20. Decision record: [ADR 0004](../../docs/adr/0004-buildkit-through-per-agent-docker-builders.md).

## Goal

A sandboxed agent of a supported provider can build images with BuildKit (`docker buildx build
--load`, plain `docker build`, and `docker compose build`), including Dockerfiles that use
`# syntax=`, without BuildKit becoming a way past nono's file and host boundary or letting one agent
interfere with another's builds.

Success: inside a sandboxed agent, `scripts/build-images.sh scaler` from the sister repository
(`docker buildx build --load -f apps/node-burst-scaler/Dockerfile -t <tag> .`) succeeds and the
image is in the daemon's image store, while a build using `RUN --security=insecure` with
`--allow security.insecure` cannot run privileged, and a build sent to the daemon's own BuildKit
(`--builder default`) is refused.

Threat model, unchanged from ADR 0003: a hallucinating or rogue agent must not use Docker to get
past nono's file and host boundary or damage things outside its own scope. Secrecy between agents
is not a goal; images are already shared.

## Non-goals

- Mediating the daemon's BuildKit: `/grpc` and `/session` stay refused.
- A Docker builder shared between agents, or a warm cache across agents.
- Registry cache import and export, `--push`, multi-platform builds, and `docker buildx bake`
  beyond what works through the Docker builder; they are not tested.
- A custom seccomp profile for the Docker builder (possible later hardening, see ADR 0004).
- Stopping Docker builders on a clean Paseo shutdown; the start-up path covers it.
- Detecting a missing buildx installation; the client's own error explains it.
- Host Docker client configuration inside the sandbox: a launch with a buildx builder definition
  sets `DOCKER_CONFIG` to the per-agent buildx directory, which is emptied on every launch and never
  receives host credentials, so the sandboxed Docker client does not read `~/.docker/config.json`.
  Registry credentials (`auths`, `credsStore`, `credHelpers`) and plugin locations
  (`cliPluginsExtraDirs`) configured there are unavailable to it; pulls of private images and
  plugins found only through that configuration may fail.

## Domain language

Uses the Runtime Security glossary: **Agent**, **Sandbox**, **Docker access**, **Docker daemon
proxy**, **Agent Docker object**, **Docker request policy**, **Docker route policy**, and the new
**Docker builder**. buildx's configuration entry that points at a Docker builder is plumbing and is
called the *buildx builder definition*; it is not a domain term.

## Architecture

### Docker builder

- One per agent, created lazily by the plugin on the agent's behalf and recorded among the agent's
  Agent Docker objects (as a container), so ownership checks, exec, and archive removal apply
  unchanged.
- Name: `nono-paseo-<agent path key>-builder`, using the same agent path key as generated anonymous
  volume names.
- Image: `moby/buildkit:rootless`, pinned by digest in the plugin.
- Command arguments: `--oci-worker-no-process-sandbox`.
- Host configuration: `SecurityOpt: ["seccomp=unconfined"]` and nothing else widened; no added
  capabilities, no host mounts, no devices, default bridge network, no restart policy.
- The Docker request policy is unchanged for agent-created containers: agents still cannot request
  `seccomp=unconfined`.

### Launch

For each launch with Docker access, after the Docker daemon proxy is ready:

1. Run `docker buildx create --name nono-paseo --driver remote --driver-opt default-load=true
   docker-container://<Docker builder name>` on the host with `BUILDX_CONFIG` set to
   `<PASEO_HOME>/nono-paseo/docker/agents/<agent>/buildx` and `DOCKER_HOST` set to the real daemon
   socket. An existing `nono-paseo` definition there is removed and created again. This works before the container
   exists.
2. Start pulling the pinned Docker builder image in the background; a failed pull is logged and
   otherwise ignored.
3. Add to the launch: a read-write grant for the buildx directory, `DOCKER_CONFIG=<buildx
   directory>`, `BUILDX_CONFIG=<buildx directory>`, and `BUILDX_BUILDER=nono-paseo`. The sandbox
   has no writable `$HOME/.docker`, so Docker's client configuration lives in that buildx
   directory.
4. Remove `DOCKER_BUILDKIT=0` from the launch environment.

If step 1 fails for any reason, the launch proceeds without the buildx grant and variables and the
reason is logged, following the rule that failed Docker access setup never refuses a launch.

### Provisioning the Docker builder

buildx always inspects the container before connecting, and retries the inspect while the container
is missing or stopped. The proxy therefore acts on `GET /containers/{name}/json` when `{name}` is
the agent's Docker builder name:

1. If the agent has no Docker builder, create it from the pinned image (pulling it if needed) and
   record it.
2. If the recorded Docker builder's image differs from the pinned image, remove and recreate it.
3. If it is not running, start it.
4. Restart its idle watchdog's countdown unless an exec connection is open.
5. Forward the inspect as usual.

Concurrent provisionings for one agent share one in-flight operation. The Docker builder is
identified by its recorded ID, never by name; the name is consulted only to recover a lost record.
When the record is lost but the agent's Docker builder still holds its name, provisioning adopts it
after checking the owner label, the pinned image, and `seccomp=unconfined` (a combination only the
plugin can create). Any other container holding the name fails provisioning with
`the Docker builder name <name> is held by a container that is not the agent's Docker builder`; an
agent's own container squatting on the name stays its own container and the build fails harmlessly.

If provisioning fails, the proxy answers the inspect with a 500 whose message starts with
`nono-paseo: could not prepare the agent's Docker builder:` and the reason, and logs it.

### Idle watchdog

A plugin-wide Docker builder idle watchdog, keyed by agent, owns the idle countdowns. A connection
relayed by an exec into the agent's Docker builder counts as activity; while any is open the Docker
builder is busy. When the last one closes, the idle watchdog starts a 15-minute countdown; when it
runs out, the plugin stops the Docker builder. The idle time is a constant with a test-only
override.

### Lifecycle

| Event | Docker builder |
|---|---|
| Launch | buildx builder definition written, image pull started; no container |
| Inspect of the Docker builder name | Created if missing, recreated if outdated, started if stopped |
| Last exec connection closes | Idle watchdog started; stopped when its countdown runs out |
| Paseo start (existing plugin-start clean-up) | For each live agent whose Docker builder is running, idle watchdog started |
| Archive, or found archived or missing at start | Removed with the agent's other Agent Docker objects; buildx directory deleted |

At Paseo start no build can be in progress, because every build connection runs through a proxy in
the Paseo daemon process. Starting the idle watchdog instead of stopping at once avoids racing a
build that starts right after the first hook.

### Docker request policy change

The `image-inspect` route accepts the `manifests` query parameter, which `docker compose build`
sends. `POST /images/load` with `quiet` is already allowed. `/grpc` and `/session` stay refused; the
refusal message for them names the `nono-paseo` builder.

## Data flow of one build

1. The agent runs `docker buildx build --load`, `docker build`, or `docker compose build`; buildx
   selects the `nono-paseo` builder through `BUILDX_CONFIG` and `BUILDX_BUILDER`.
2. `GET /containers/<Docker builder name>/json` through the agent's Docker daemon proxy triggers
   provisioning (above).
3. buildx execs `buildctl dial-stdio` into the Docker builder, an ordinary exec into an Agent Docker
   object. The build context, secrets, and local outputs travel over this stream, read and written
   by the sandboxed client.
4. The built image arrives as `POST /images/load`.
5. The exec connection closes; the idle watchdog starts its countdown.

Observed in a manual experiment on Docker Desktop 29.9.3 with buildx 0.38.1 and Compose 5.7.0:
`docker buildx build --load` used `_ping`, `info`, container inspect, exec create and start, and
`images/load`, with no `/grpc` or `/session`; plain `docker build` loads only with
`default-load=true`; Compose additionally calls `GET /images/<name>/json?manifests=1`; a missing
container produces repeated inspects only, a stopped one repeated inspect and failing exec, until
buildx gives up after about 20 seconds.

## Error handling

| Failure | Behaviour |
|---|---|
| `docker buildx create` fails at launch | Launch without the buildx grant and variables; reason logged |
| Background image pull fails | Logged; provisioning pulls again |
| Creating or starting the Docker builder fails | Inspect answered with a 500 carrying the reason; logged |
| Stopping an idle Docker builder fails | Logged; the next idle period retries |
| Agent stops or removes its Docker builder | Allowed; the next inspect starts or recreates it |
| Agent selects another builder | Its `/grpc` or `/session` request is refused with a message naming `nono-paseo` |

## Testing expectations

Unit tests:

- An inspect naming the agent's Docker builder triggers provisioning, and no other request does.
- Provisioning creates, recreates an outdated, or starts the Docker builder, and records it as an
  Agent Docker object; concurrent provisionings share one operation; failure yields the 500 reply.
- The created container's configuration is exactly the one above, and agent-created containers
  still cannot set `seccomp=unconfined`.
- The idle watchdog starts its countdown on the last closed exec connection, cancels it on new
  activity, and stops the Docker builder when the countdown runs out.
- The plugin-start clean-up starts idle watchdogs for running Docker builders of live agents and
  removes those of archived or missing agents together with their buildx directories.
- The launch adds the buildx grant and variables, drops `DOCKER_BUILDKIT=0`, and launches without
  them when `docker buildx create` fails.
- `image-inspect` accepts `manifests`.

Docker integration suite, inside a sandboxed agent:

- `docker buildx build --load` and `docker build` of a Dockerfile starting with
  `# syntax=docker/dockerfile:1` succeed and the image exists afterwards.
- `docker compose build` succeeds.
- A build with `RUN --security=insecure` and `--allow security.insecure` does not run privileged.
- `docker buildx build --builder default` is refused.
- With a short test idle time, the Docker builder stops and the next build starts it again.
- Archiving the agent removes the Docker builder.

## Rollout and migration

- No migration: existing agents get the buildx builder definition at their next launch, and their
  Docker builder on their first build.
- Clients that call the legacy `POST /build` directly keep working unchanged.
- Documentation: update `docs/features/docker-access.md` (BuildKit statements and the Docker
  builder), `docs/ARCHITECTURE.md` where it describes the Docker daemon proxy's scope, and
  `docs/TESTING.md` if the integration suite gains setup. ADR 0004 and the glossary are written with
  this spec.

## Implementation verification items

- buildx stops retrying and shows the message when the inspect returns 500.
- The Docker builder starts in the integration suite's environment (a Linux daemon). If AppArmor or
  anything else there needs more than `seccomp=unconfined`, implementation stops for a design
  decision instead of widening the configuration.
- `docker buildx create` with `DOCKER_HOST` pointing at the real socket only inspects the container
  and needs no BuildKit connection.

## UI Design

ui-design: not-required

## Open questions

None.
