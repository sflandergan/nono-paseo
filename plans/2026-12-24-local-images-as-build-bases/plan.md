# Local Images as Build Bases Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** A buildx build in an agent's Docker builder can be `FROM` an image the same agent built,
loaded, or tagged earlier, under any name and without a registry.

**Architecture:** The Docker daemon proxy records Agent Docker images while it relays load, tag, and
build replies. Each Docker builder starts a read-only Docker image mirror that BuildKit asks before a
registry. The mirror asks the plugin over an exec the plugin opened, and the plugin copies recorded
images from the daemon into the Docker builder.

**Tech Stack:** TypeScript on Node 26 with `node:test`, busybox `sh` and `nc` in the pinned
`moby/buildkit` rootless image, the Docker Engine API over a unix socket.

## Global Constraints

- No new dependency and no other Docker builder image: the mirror uses the pinned image's own `sh` and
  `nc`.
- The mirror listens only on the container's loopback address.
- Everything the plugin runs in the Docker builder runs as its default user (uid 1000). Nothing runs as
  root, and Docker's archive API is not used.
- The container's security options, mounts, capabilities, and network stay unchanged.
- The plugin waits at most 5 seconds for the Docker image mirror channel. A copy is abandoned after 10
  minutes.
- Only Agent Docker images whose names still point to the recorded image are served. Everything read
  from the channel is untrusted.
- A failed recording, copy, or removal logs a warning and never fails a load, tag, build, or inspect.
- A Docker objects file without image records stays valid.
- Commits carry no `Co-Authored-By` line.

---

## Docs used

- [spec.md](spec.md) and [ADR 0010](../../docs/adr/0010-local-build-bases-through-docker-image-mirror.md),
  with ADRs 0003, 0004, and 0006
- `docs/ARCHITECTURE.md`, `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, `docs/LOGGING.md` (empty)
- `docs/features/docker-access.md` and the
  [Runtime Security glossary](../../docs/contexts/runtime-security/CONTEXT.md)

## Domain model

| Glossary term | Modules and types |
|---|---|
| Agent Docker image | `agent-docker-image.ts` (`AgentDockerImage`); `AgentDockerObjects.dockerImages`, `recordDockerImage`, `forgetDockerImage`; `docker-daemon-proxy/agent-docker-image-recording.ts` |
| Docker image mirror | `docker-builder/docker-image-mirror.ts` (`DockerImageMirror`), `docker-image-mirror-scripts.ts` |
| Docker image mirror channel | `docker-builder/docker-image-mirror-channel.ts` (`DockerImageMirrorChannel`) |
| Docker registry host | `DockerRegistryHost` in `docker-image-name.ts` |
| Docker builder | `docker-builder-container.ts` (`DOCKER_BUILDER_START_COMMAND`, `isCurrentDockerBuilder`), `docker-builder-exec.ts` (`DockerBuilderExec`), `docker-builders.ts` |
| Docker route policy | `DaemonResponseHandling.dockerImages`, set by the load, tag, and build route policies |

- **New value objects:** `DockerImageName`, `DockerImageId`, `DockerRegistryHost`.
- **Reused:** `AgentId`, `ContainerId`, `ExecId`.
- **Infrastructure, named after its job:** `text-lines.ts`, `docker-raw-stream.ts`,
  `docker-image-lookup.ts`, `docker-image-copy.ts`.

"Docker image mirror channel" and "Docker registry host" are the glossary names of the spec's "mirror
channel" and "registry host". The user approved them on 2026-12-24.

## Tasks

| # | Objective | Primary files | Verification | File |
|---|---|---|---|---|
| 1 | Remember an agent's Docker images | `docker-image-name.ts`, `docker-image-id.ts`, `agent-docker-objects.ts`, `saved-agent-docker-objects.ts` | Unit tests | [tasks/01-remember-agent-docker-images.md](tasks/01-remember-agent-docker-images.md) |
| 2 | Record images from load, tag, and build replies | `agent-docker-image-recording.ts`, `http-request-relay.ts`, `image-route-policies.ts` | Unit tests through the proxy | [tasks/02-record-images-from-replies.md](tasks/02-record-images-from-replies.md) |
| 3 | Start Docker builders with a Docker image mirror and replace outdated ones | `docker-image-mirror-scripts.ts`, `docker-builder-container.ts`, `docker-builder-provisioner.ts` | Unit tests; throwaway container | [tasks/03-start-with-docker-image-mirror.md](tasks/03-start-with-docker-image-mirror.md) |
| 4 | Copy images into a Docker builder | `docker-raw-stream.ts`, `docker-builder-exec.ts`, `docker-image-copy.ts` | Unit tests | [tasks/04-copy-images-into-docker-builder.md](tasks/04-copy-images-into-docker-builder.md) |
| 5 | Serve an agent's images as build bases | `docker-image-mirror.ts`, `docker-image-mirror-channel.ts`, `docker-builders.ts` | Unit tests | [tasks/05-serve-images-as-build-bases.md](tasks/05-serve-images-as-build-bases.md) |
| 6 | Prove local build bases and document them | `docker-local-build-bases.ts`, `docs/`, `README.md` | Integration suite; manual macOS check | [tasks/06-prove-and-document-build-bases.md](tasks/06-prove-and-document-build-bases.md) |

Run the tasks in order. Each one leaves the unit tests, type check, and format check passing.

## Verification baseline

1. After every task, together: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`.
2. After Task 6: `pnpm build`, then `pnpm test:integration`.

## Evidence from planning

The code in the task files was written and run in a scratch copy of the repository on 2026-12-24.
After each task the type check, format check, and unit tests passed (915 tests at the end). The
integration suite passed with the new scenario (19 tests) on Docker Desktop 29.10 for Mac. Only names,
comments, and warning wording changed after that run.

| Point the spec left to verify | Result |
|---|---|
| Classic image store | Works in Docker 29.10 with the containerd image store turned off |
| Linux host | Not run directly; the integration job in CI covers it |
| Plain HTTP to a listed `localhost` registry | BuildKit still sends it plain HTTP after the mirror answers 404 |
| Copies longer than 90 seconds | BuildKit waited 585 seconds for an answer and then built |
| Scripts carried in the start command | Work, also after a stop and a restart |
| Removal of outdated copies as uid 1000 | Works |

## Decisions and assumptions

- **Copies are exported by image ID, not by name.** By name, a tag that moves during the export could
  leave the new image stored under the old ID.
- **Unrecorded outdated Docker builders are replaced only when they use the pinned image.** One from an
  older image still fails with the "name is held" error, as today.
- **A build may be interrupted in one narrow case.** buildx inspects the Docker builder shortly before it
  opens its exec connection. If a second build's inspect needs a restart for a new Docker registry host
  in that gap, the first build can fail. Simultaneous inspects share one preparation, so this needs two
  builds a few milliseconds apart and a new host. It is accepted.
- **Quiet legacy builds are not recorded.** With `DOCKER_BUILDKIT=0 docker build -q`, the daemon reports
  only an image ID, and the spec records reported names. Task 6 documents this limit.
- **`FROM` by digest** reaches the mirror without a name to check, so it is served only from an existing
  copy. Task 6 documents this limit.
