# BuildKit through per-agent Docker builders Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** A sandboxed agent of a supported provider can build images with BuildKit (`docker buildx build --load`, `docker build`, `docker compose build`) through its own rootless Docker builder, without BuildKit becoming a way past nono's file and host boundary.

**Architecture:** The daemon's `/grpc` and `/session` stay refused. For each agent the plugin lazily creates a rootless `moby/buildkit` container (the Docker builder, one of the agent's Agent Docker objects) and writes a per-agent buildx configuration whose `remote` driver reaches it by `docker-container://`, that is, through an ordinary exec into an Agent Docker object. The Docker daemon proxy creates and starts the Docker builder when buildx inspects it by name, and a plugin-wide idle watchdog stops it 15 minutes after its last exec connection closes. Launches gain a read-write grant for the buildx directory plus `DOCKER_CONFIG`, `BUILDX_CONFIG`, and `BUILDX_BUILDER`.

**Tech Stack:** TypeScript on Node 26 (`node --test`, type stripping), pnpm, `@getpaseo/plugin`, the Docker Engine HTTP API over a unix socket, the Docker CLI with buildx on the host.

## Global Constraints

Copied from [spec.md](spec.md) and ADR 0004:

- Docker builder image: `moby/buildkit:rootless`, pinned by digest in the plugin; command arguments `--oci-worker-no-process-sandbox`.
- Docker builder host configuration: `SecurityOpt: ["seccomp=unconfined"]` and nothing else widened; no added capabilities, no host mounts, no devices, default bridge network, no restart policy.
- Docker builder name: `nono-paseo-<agent path key>-builder`, using the same agent path key as generated anonymous volume names.
- The Docker request policy is unchanged for agent-created containers: agents still cannot request `seccomp=unconfined`.
- `/grpc` and `/session` stay refused; their refusal message names the `nono-paseo` builder.
- buildx builder definition name: `nono-paseo`; created with `docker buildx create --name nono-paseo --driver remote --driver-opt default-load=true docker-container://<Docker builder name>`, run on the host with `BUILDX_CONFIG=<PASEO_HOME>/nono-paseo/docker/agents/<agent>/buildx` and `DOCKER_HOST` set to the real daemon socket.
- Launch with Docker access gains a read-write grant for the buildx directory, `DOCKER_CONFIG=<buildx directory>`, `BUILDX_CONFIG=<buildx directory>`, and `BUILDX_BUILDER=nono-paseo`; `DOCKER_BUILDKIT=0` is no longer set (see Assumptions for the failure case).
- Failed Docker access setup never refuses a launch: a failed `docker buildx create` is logged and the launch proceeds without the buildx grant and variables.
- Idle time: 15 minutes, a constant with a test-only override.
- Docker builder identified by its recorded ID; the name is consulted only to recover a lost record, after checking the owner label, the pinned image, and `seccomp=unconfined`; concurrent provisionings for one agent share one in-flight operation.
- If provisioning fails, the proxy answers the inspect with a 500 whose message starts with `nono-paseo: could not prepare the agent's Docker builder:` and the reason, and logs it.
- Non-goals: mediating the daemon's BuildKit, a shared Docker builder or warm cross-agent cache, registry cache/`--push`/multi-platform/`bake` testing, a custom seccomp profile, stopping Docker builders on clean Paseo shutdown, detecting a missing buildx installation.
- `image-inspect` accepts the `manifests` query parameter; `POST /images/load` with `quiet` is already allowed.

## Assumptions (resolved with the user or verified in the code)

- **`DOCKER_CONFIG` (added during implementation in `9386fa3`, approved in review round 01):** the sandbox has no writable `$HOME/.docker`, so a launch with a buildx builder definition sets `DOCKER_CONFIG=<buildx directory>`, the per-agent buildx directory it already grants read-write. The sandboxed Docker client therefore does not read `~/.docker/config.json`: registry credentials (`auths`, `credsStore`, `credHelpers`) and plugin locations (`cliPluginsExtraDirs`) configured there are unavailable inside the sandbox, and pulls of private images and plugins found only through that configuration may fail. The directory is emptied on every launch and host credentials are never copied into it.
- **`DOCKER_BUILDKIT=0` on failure (user decision):** it is dropped only when the buildx builder definition was written. When `docker buildx create` fails, the launch keeps `DOCKER_BUILDKIT=0` so plain `docker build` still uses the legacy builder.
- **Idle watchdog after an inspect (user decision):** provisioning restarts the idle watchdog's full countdown unless an exec connection is open, so a prepared but never used Docker builder still stops. Opening an exec connection cancels the countdown; the last close starts it again.
- **"An existing `nono-paseo` definition is removed and created again"** is implemented by deleting the agent's whole buildx directory and creating it fresh before `docker buildx create`, which also discards anything the sandboxed agent wrote there.
- The image is pulled and referenced as `moby/buildkit@sha256:0d706fe3ed5604c894881c3c2b15a15f786f90520c3e40d3954b93c03db52585`, the multi-platform index digest `moby/buildkit:rootless` resolved to on 2026-12-16 (checked with `docker buildx imagetools inspect`). The tag is dropped from the reference because a digest reference is what the daemon matches; "rootless" is a property of that digest.
- The background image pull starts only after the buildx builder definition was written; when `docker buildx create` fails there is nothing to build with.
- A buildx directory of an agent that was archived while the plugin was not running and that never created an Agent Docker object has no file to find it by and stays on disk; it holds only a small buildx configuration.
- The proxy keeps advertising `Builder-Version: 1` on `/_ping`. Verified on 2026-12-16 with Docker CLI 29.10.0 against a header-rewriting pass-through: with `DOCKER_BUILDKIT` unset and that header, plain `docker build` still goes through buildx (`/grpc`), and only `DOCKER_BUILDKIT=0` selects the legacy `POST /build`. No ping change is needed.
- The integration suite sets the test-only idle override `NONO_PASEO_DOCKER_BUILDER_IDLE_MS=20000` on the disposable daemon.

## Domain model

Glossary: [Runtime Security](../../docs/contexts/runtime-security/CONTEXT.md). No glossary or ADR change is needed; ADR 0004 and the **Docker builder** term are already committed. The buildx builder definition is plumbing, not a domain term. "Provisioning" and the "idle watchdog" are effect-named mechanics.

| Glossary term | Modules and types implementing it |
|---|---|
| **Docker builder** | `docker-builder/docker-builder-name.ts` (`DockerBuilderName`, `dockerBuilderNameFor`), `docker-builder/docker-builder-image.ts` (pinned image, `DockerBuilderImage`), `docker-builder/docker-builder-container.ts` (container body and daemon calls), `docker-builder/docker-builder-provisioner.ts` (`DockerBuilderProvisioner`), `docker-builder/docker-builder-idle-watchdog.ts` (`DockerBuilderIdleWatchdog`), `docker-builder/docker-builders.ts` (`DockerBuilders`, `AgentDockerBuilder`) |
| **Agent Docker object** | `agent-docker-objects.ts` (`recordDockerBuilder`, `dockerBuilder`, state field `dockerBuilder`), `agent-docker-objects-file.ts` |
| **Docker daemon proxy** | `docker-daemon-proxy/provision-docker-builder-on-inspect.ts`, `http-request-relay.ts`, `upgrade-request-relay.ts`, `docker-request-decision.ts` (`DockerProxyContext.dockerBuilder`) |
| **Docker request policy** / **Docker route policy** | `request-policy/route-policies/image-route-policies.ts` (`image-inspect` `manifests`), `request-policy/docker-request-policy.ts` (`/grpc`, `/session` refusal) |
| **Docker access** | `docker-access.ts`, `agent-launch-docker-access.ts` (`AgentLaunchDockerAccess`), `agent-proxy-registry.ts`, `agent-docker-objects-removal.ts`, `archived-agent-clean-up.ts` |
| **Profile application** | `profile-application/apply-profile.ts` (`ApplyProfileOptions.docker`), `profile-application/nono.ts` (`buildxDirectory` grant) |

Value objects introduced: `DockerBuilderName` (branded, derived only by `dockerBuilderNameFor`), `BuildxBuilderDefinition` (validated `DirectoryPath` plus the builder name), `AgentLaunchDockerAccess` (the Docker daemon proxy socket plus the buildx builder definition or `null`). Reused: `AgentId`, `AgentPathKey`, `ContainerId`, `DirectoryPath`, `UnixSocketPath`, `ContainerReference`.

## Docs used

`docs/agents/planner.md`, `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`, `docs/contexts/runtime-security/CONTEXT.md`, `docs/adr/index.md`, ADR 0003 and 0004, `docs/features/index.md` and `docs/features/docker-access.md`, `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`, `docs/LOGGING.md` (empty), `docs/CI.md`.

## Verification baseline

Every code task ends with its focused test run, then `pnpm run typecheck`. The last code task (09) runs the full gate: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration`. Run `pnpm run format` before each commit so `format:check` stays green. Documentation-only task 10 needs no verification.

## Tasks

| # | Task | Objective | Primary files | Task-local verification |
|---|---|---|---|---|
| 01 | [Docker request policy for BuildKit clients](tasks/01-docker-request-policy.md) | `image-inspect` accepts `manifests`; `/grpc` and `/session` refusals name the `nono-paseo` builder | `image-route-policies.ts`, `docker-request-policy.ts` | `image-route-policies.test.ts`, `docker-request-policy.test.ts` |
| 02 | [Record the Docker builder among Agent Docker objects](tasks/02-record-docker-builder.md) | Agent Docker objects remember which container is the Docker builder | `agent-docker-objects.ts`, `agent-docker-objects-file.ts` | `agent-docker-objects.test.ts`, `agent-docker-objects-file.test.ts` |
| 03 | [Docker builder name, image, and container](tasks/03-docker-builder-container.md) | Name, pinned image and pull, exact container configuration, daemon calls; fake daemon learns images and container state | `docker-builder/*.ts`, `docker-daemon-failure.ts`, `fake-docker-daemon.ts` | `docker-builder-*.test.ts`, `container-create-policy.test.ts` |
| 04 | [Provision the Docker builder](tasks/04-provision-docker-builder.md) | Create, recreate an outdated, or start the Docker builder; concurrent provisionings share one operation | `docker-builder-provisioner.ts` | `docker-builder-provisioner.test.ts` |
| 05 | [Docker builder idle watchdog](tasks/05-docker-builder-idle-watchdog.md) | Start, cancel, and run out per-agent idle countdowns; test-only idle override | `docker-builder-idle-watchdog.ts` | `docker-builder-idle-watchdog.test.ts` |
| 06 | [Docker daemon proxy prepares and watches the Docker builder](tasks/06-proxy-prepares-docker-builder.md) | Inspect of the builder name provisions it (500 on failure); exec connections count as activity | `docker-builders.ts`, proxy relays, registry, `docker-access.ts` | `docker-builders.test.ts`, `docker-builder-proxy.test.ts`, proxy suites |
| 07 | [Launch with a buildx builder definition](tasks/07-launch-buildx-definition.md) | Write the buildx definition at launch; grant, `BUILDX_*`, no `DOCKER_BUILDKIT=0`; background pull | `buildx-builder-definition.ts`, `agent-launch-docker-access.ts`, `apply-profile.ts`, `nono.ts`, `docker-access.ts`, `index.server.ts` | `buildx-builder-definition.test.ts`, `apply-profile.test.ts`, `docker-access.test.ts`, `plugin-entrypoint.test.ts` |
| 08 | [Docker builder lifecycle at archive and plugin start](tasks/08-docker-builder-lifecycle.md) | Archive removes buildx directory and idle state; plugin start starts idle watchdogs for running builders | `agent-docker-objects-removal.ts`, `archived-agent-clean-up.ts`, `docker-access.ts` | `docker-access.test.ts` |
| 09 | [Integration suite for BuildKit builds](tasks/09-integration-builds.md) | Real sandboxed builds, refusals, insecure entitlement, failed provisioning message, idle stop, archive | `test/integration/**`, `Dockerfile`, `container.ts`, `docs/TESTING.md` | full gate |
| 10 | [Documentation](tasks/10-documentation.md) | Feature map, architecture, README, TESTING reflect Docker builders | `docs/features/*`, `docs/ARCHITECTURE.md`, `README.md` | none (docs only) |
