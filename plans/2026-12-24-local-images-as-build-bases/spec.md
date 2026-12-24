# Local images as build bases in the Docker builder

Issue: [#52](https://github.com/sflandergan/nono-paseo/issues/52)

## Goal

A buildx build in an agent's Docker builder can use an image the same agent built, loaded, or tagged
earlier as its `FROM` source, without a registry. This holds for every name, including names with a
registry host such as `ghcr.io/me/app:dev` or `localhost:5000/app:dev`.

Today the Docker builder resolves `FROM` only through registries, while `--load` puts results in the
daemon's image store, which the Docker builder cannot see.

## Non-goals

- Images the agent did not build, load, or tag, such as images built on the host or by other agents.
- Builds whose result is never loaded into the daemon, such as `--push` or `--output type=local`.
- `FROM` between images built in one bake or Compose command. Those need bake's
  `contexts = { A = "target:a" }` or Compose's `additional_contexts: service:a`.
- Restricting which user an agent may exec as in its Docker builder; see [#53](https://github.com/sflandergan/nono-paseo/issues/53).

## Terms

*Agent Docker image* and *Docker image mirror* are defined in the
[Runtime Security glossary](../../docs/contexts/runtime-security/CONTEXT.md). The decision is recorded
in [ADR 0010](../../docs/adr/0010-local-build-bases-through-docker-image-mirror.md).

## Architecture

### Agent Docker images

- The proxy records an image name and the image ID it points to after each successful:
  - `POST /images/load`, for every name the daemon reports as loaded;
  - `POST /images/{image}/tag`, for the new name; and
  - `POST /build`, for every name the daemon reports as tagged.
- Names are recorded in normalized form with their registry host: `app` becomes
  `docker.io/library/app:latest`, and `ghcr.io/me/app:dev` stays as it is.
- The record is saved before the client receives the end of the reply, so the next build sees it.
- Replies are still passed through as they arrive; the proxy reads the names while relaying.
- Records are saved in the agent's Docker objects file. A file without them stays valid.
- An image is served only while its name still points to the recorded ID. A name the daemon no longer
  has is forgotten.
- Agent Docker images are not Agent Docker objects: archiving forgets the records and leaves the
  images in the daemon, as today.

### Docker image mirror

- The mirror is a read-only registry inside the Docker builder. It listens only on the container's
  loopback address and uses the pinned image's own `sh` and `nc`.
- The Docker builder's start command contains the BuildKit configuration and the mirror's scripts. It
  writes them, starts the mirror, and then runs BuildKit as today, so the mirror returns whenever the
  container starts.
- BuildKit asks a mirror only for registry hosts its configuration lists; it has no wildcard. The
  configuration lists `docker.io` and every registry host of the agent's Agent Docker images.
- The start command builds the configuration from a host list kept in the container. When buildx
  inspects the Docker builder and an Agent Docker image has a host that is not listed, the plugin adds
  the host and restarts the container before answering. The build cache is kept.
- The restart happens only when no exec connection into the Docker builder is open. Otherwise it waits
  for a later inspect, so it never breaks a running build.
- BuildKit tells the mirror which registry host it is resolving, so equal paths on different hosts
  stay distinct.
- The mirror answers 404 for anything it does not have, and BuildKit then asks the image's registry.

### Mirror channel

- The mirror channel is an exec into the Docker builder, opened by the plugin directly on the daemon.
  The mirror sends image names over it and the plugin answers `ready` or `not found`.
- The plugin opens it when buildx inspects the Docker builder, before the inspect is answered, and
  waits at most 5 seconds. An open channel is reused and a dropped one is opened again.
- It is closed when the Docker builder stops, the agent is archived, or the plugin closes.
- It is not an exec connection of the agent, so it never delays the idle stop.

### Users and permissions

- The mirror, the channel, and every copy run as the Docker builder's default user (uid 1000). The
  plugin runs nothing as root in the container and does not use Docker's archive API, which would
  leave root-owned files.
- The container's security options, mounts, capabilities, and network are unchanged.

## Data flow

1. The agent builds image A. buildx loads it through the proxy, which records it.
2. The agent builds image B, which is `FROM` A. buildx inspects the Docker builder; the plugin starts
   it if needed and opens the mirror channel.
3. BuildKit asks the mirror for A. The mirror sends A's name over the channel.
4. The plugin validates the name and checks it against the agent's records and the daemon.
5. If the Docker builder has no copy of that image ID, the plugin streams the image from
   `GET /images/get` into the container. Concurrent requests for one image share one copy.
6. The copy is extracted to a temporary directory and then renamed to one named after the image ID,
   so a partial copy is never served.
7. The plugin checks that the name still points to the same ID, and answers `ready`.
8. BuildKit takes the manifest from the mirror, plus any layers its cache no longer has.

Copies whose image ID no longer belongs to an Agent Docker image are removed when buildx next inspects
the Docker builder and no exec connection into it is open.

## Error handling

- **Unknown image, failed copy, or closed channel:** the mirror answers 404 and BuildKit asks the
  image's registry. For a local-only image the build then fails with the same kind of error as today.
- **Slow copy:** abandoned after 10 minutes and answered `not found`.
- **Channel cannot be opened:** a warning is logged and the inspect is answered normally.
- **New registry host while another build runs:** a build `FROM` an image on that host fails as today
  until buildx connects with no other build running; a warning is logged.
- **Failed copy, recording, or removal:** a warning is logged with the image name and reason. It never
  fails the load, tag, or build.
- **Daemon without an OCI layout in `GET /images/get`:** treated as a failed copy. Docker 25 and newer
  provide it.

## Security

- The Docker builder is under the agent's control, so everything read from the channel is untrusted.
  Lines are limited in length, names must parse as image references, and only the agent's recorded
  images are copied.
- An agent that changes its own mirror affects only its own builds.
- Registry hosts are validated before they are written into the host list, so a name cannot inject
  other BuildKit configuration.
- The channel exposes nothing new: an agent can already export daemon images through its proxy.
- Build steps can reach the mirror on loopback. It serves only copies of the agent's own images.

## Testing

Unit tests:

- recording names from load, tag, and `/build` replies, including failed operations and untagged loads;
- name normalization, with and without a registry host;
- adding a registry host with a restart, and deferring it while an exec connection is open;
- refusing registry hosts that could change the configuration;
- a moved or removed name not being served;
- saved files with and without image records;
- malformed, overlong, and unrecorded names on the channel;
- shared, failed, and timed-out copies;
- the channel opening, being reused, reopening, and closing; and
- replacing a Docker builder whose start command differs, including one found by name.

Integration scenario, on the disposable daemon:

- build A, then build B `FROM` A with `docker buildx build`;
- repeat with `--pull --no-cache` after a cache prune;
- repeat after the Docker builder stops when idle;
- rebuild A and check that B uses the new A;
- build B `FROM` an A tagged with another registry host;
- check that a public `FROM` still works; and
- check that a local image the agent did not create is not served.

A manual check on macOS with Docker Desktop repeats the first two steps.

## Evidence and unverified points

Throwaway containers of the pinned Docker builder image, on Docker 29.10 with the containerd image
store, showed that:

- BuildKit resolves a local image through such a mirror, including after a prune with `--pull`;
- it falls back to Docker Hub when the mirror answers 404 or is down, and to `ghcr.io` when the mirror
  answers 404;
- it asks the mirror for `ghcr.io`, `quay.io`, and `localhost:5999` once they are listed, naming the
  host in the request, and ignores a `*` entry;
- adding hosts and restarting took under a second and kept the build cache;
- it waited 90 seconds for a copy without failing; and
- the mirror works again after a container restart once the channel is reopened.

Implementation must verify:

- the classic (non-containerd) image store and a Linux host;
- that listing a `localhost` registry keeps BuildKit's plain-HTTP access to a real one;
- copies longer than 90 seconds, up to the 10-minute limit;
- scripts carried in the start command, because the probe copied them in as files; and
- removal of outdated copies as uid 1000.

## Rollout

- A Docker builder whose start command differs from the current one is out of date and is replaced at
  the next provisioning. Each existing agent loses its build cache once.
- Images built before the upgrade have no record and must be rebuilt or tagged again.
- Rolling back needs no migration: the older plugin ignores the image records. It keeps using an
  already replaced Docker builder, whose mirror answers 404 because no channel is open.
- The implementation updates `docs/ARCHITECTURE.md` and `docs/features/docker-access.md`, including
  the limits listed under non-goals.

## UI Design

```text
ui-design: not-required
```

## Open questions

None.
