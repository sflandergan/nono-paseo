# Local images as build bases in the Docker builder

Issue: [#52](https://github.com/sflandergan/nono-paseo/issues/52)

## Goal

A buildx build in an agent's Docker builder can use any image in the host's Docker daemon as its `FROM`
source, without a registry, like a build with Docker's default builder. This holds for every name,
including names with a registry host such as `ghcr.io/me/app:dev` or `localhost:5000/app:dev`.

Build results already reach the host's Docker daemon. The Docker builder does not put them there itself:
the buildx client receives the result and loads it through the Docker daemon proxy
(`POST /images/load`). The plugin makes this the default with `default-load=true`, so `--load` is not
needed unless a build chooses another output. This feature adds the opposite direction: today the Docker builder resolves `FROM` only
through registries and cannot see the daemon's image store.

## Non-goals

- Separating the images of different agents. All agents and the host share the daemon's image names, and
  an agent can already list, inspect, export, tag, and remove every image through its Docker daemon proxy.
- Preferring the registry over a daemon image, also with `--pull`; see [Limits](#limits).
- Builds whose result is never loaded into the daemon, such as `--push` or `--output type=local`.
- `FROM` between images built in one bake or Compose command. Those need bake's
  `contexts = { A = "target:a" }` or Compose's `additional_contexts: service:a`.
- Restricting which user an agent may exec as in its Docker builder; see [#53](https://github.com/sflandergan/nono-paseo/issues/53).

## Terms

*Docker image mirror*, *Docker image mirror channel*, and *Docker registry host* are defined in the
[Runtime Security glossary](../../docs/contexts/runtime-security/CONTEXT.md). The decision is recorded
in [ADR 0010](../../docs/adr/0010-local-build-bases-through-docker-image-mirror.md), and how the mirror's
scripts are shipped in [ADR 0011](../../docs/adr/0011-ship-container-scripts-in-the-plugin-bundle.md).

## Architecture

### Images in the daemon

- The daemon's image store is the only source of truth. The plugin keeps no record of images and does
  not read load, tag, or build replies.
- Image names are compared in their full form with their registry host: `app` becomes
  `docker.io/library/app:latest`, and `ghcr.io/me/app:dev` stays as it is.
- A name is looked up in the daemon each time BuildKit asks for it, so a rebuilt image is used by the
  next build.

### Docker image mirror

- The mirror is a read-only registry inside the Docker builder. It listens only on the container's
  loopback address and uses the pinned image's own `sh` and `nc`.
- The mirror's scripts are shell files in the plugin's source, outside the TypeScript code. The build
  bundles them as text into the plugin. The plugin puts their full text into the command
  of the container it creates (`sh -c "<start script>"`), so they need no mount, file copy, or custom
  image. Each time the container starts, the start script writes them to files in the Docker builder's
  home directory, writes the BuildKit configuration, starts the mirror, and then runs BuildKit as today.
- BuildKit asks a mirror only for registry hosts its configuration lists; it has no wildcard. The
  configuration lists `docker.io` and every registry host found among the daemon's image names.
- The start command builds the configuration from a host list kept in the container. When buildx
  inspects the Docker builder and an image in the daemon has a host that is not listed, the plugin adds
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
  waits at most 5 seconds. The steps before it (listing images, adding registry hosts with a restart,
  and removing copies) share a limit of 10 seconds, so the mirror delays an inspect by at most 15
  seconds. In the integration suite buildx gives up on failing inspects after about 20. An open channel is reused and a dropped one is opened again.
- It is closed when the Docker builder stops, the agent is archived, or the plugin closes.
- It is not an exec connection of the agent, so it never delays the idle stop.

### Users and permissions

- The mirror, the channel, and every copy run as the Docker builder's default user (uid 1000). The
  plugin runs nothing as root in the container and does not use Docker's archive API, which would
  leave root-owned files.
- The container's security options, mounts, capabilities, and network are unchanged.

## Data flow

1. The agent builds image A, and buildx loads it into the daemon.
2. The agent builds image B, which is `FROM` A. buildx inspects the Docker builder; the plugin starts
   it if needed and opens the mirror channel.
3. BuildKit asks the mirror for A. The mirror sends A's name over the channel.
4. The plugin validates the name and looks up its image ID in the daemon.
5. If the Docker builder has no copy of that image ID, the plugin streams the image from
   `GET /images/get` into the container. Concurrent requests for one image share one copy.
6. The copy is extracted to a temporary directory and then renamed to one named after the image ID,
   so a partial copy is never served.
7. The plugin answers `ready` with that image ID. A name that moves during the copy is served as the
   image it pointed to when BuildKit asked.
8. BuildKit takes the manifest from the mirror, plus any layers its cache no longer has.

Copies of images that no longer have a name in the daemon are removed when buildx next inspects
the Docker builder and no exec connection into it is open.

## Error handling

- **Unknown image, failed copy, or closed channel:** the mirror answers 404 and BuildKit asks the
  image's registry. For a local-only image the build then fails with the same kind of error as today.
- **Slow copy:** abandoned after 10 minutes and answered `not found`.
- **Channel cannot be opened:** a warning is logged and the inspect is answered normally.
- **Steps before the channel exceed 10 seconds:** a warning is logged, the remaining ones are left to the
  next inspect, and the channel is opened.
- **New registry host while another build runs:** a build `FROM` an image on that host fails as today
  until buildx connects with no other build running; a warning is logged.
- **Failed copy or removal:** a warning is logged with the reason. It never fails the inspect; a build
  falls back to the image's registry.
- **Daemon without an OCI layout in `GET /images/get`:** treated as a failed copy. Docker 25 and newer
  provide it.

## Limits

- BuildKit asks the mirror before the registry, also with `--pull`. An old copy of a public image such
  as `node:24` in the daemon is therefore used until `docker pull node:24` refreshes it.
- BuildKit does not tell the mirror which platform it needs. With the containerd image store, a platform
  missing in the daemon is fetched from the registry. An image stored for one platform only, which is
  every image in the classic store, is served as it is, and BuildKit warns with
  `InvalidBaseImagePlatform`.
- `FROM` by digest reaches the mirror without a name, so it is served only from an existing copy.

## Security

- The Docker builder is under the agent's control, so everything read from the channel is untrusted.
  Lines are limited in length, and names must parse as image names before they reach the daemon.
- An agent that changes its own mirror affects only its own builds.
- Registry hosts are validated before they are written into the host list, so a name cannot inject
  other BuildKit configuration.
- The channel gives an agent nothing new: it can already export every daemon image through its proxy.
- Build steps can reach the mirror on loopback, so code run by a build can read any daemon image whose
  name it knows. The same code run directly by the agent can already do so through the proxy. The
  mirror offers no way to list images.

## Testing

Unit tests:

- full image names, with and without a registry host;
- refusing registry hosts that could change the configuration;
- adding a registry host with a restart, and deferring it while an exec connection is open;
- serving a daemon image, a rebuilt image, and a name the daemon does not have;
- malformed and overlong requests on the channel;
- shared, failed, and timed-out copies;
- the channel opening, being reused, reopening, and closing;
- opening the channel although an earlier step exceeds its time limit; and
- replacing a Docker builder whose start command differs, including one found by name.

Integration scenario, on the disposable daemon:

- build A, then build B `FROM` A with `docker buildx build`;
- repeat with `--pull --no-cache` after a cache prune;
- repeat after the Docker builder stops when idle;
- rebuild A and check that B uses the new A;
- build B `FROM` an A tagged with another registry host;
- check that a public `FROM` still works; and
- build B `FROM` an image that only the host tagged.

A manual check on macOS with Docker Desktop repeats the first two steps.

## Evidence

Throwaway containers of the pinned Docker builder image, on Docker 29.10 for Mac, showed that:

- BuildKit resolves a local image through such a mirror, including after a prune with `--pull`, with the
  containerd and the classic image store;
- it falls back to Docker Hub when the mirror answers 404 or is down, and to `ghcr.io` when the mirror
  answers 404;
- it asks the mirror for `ghcr.io`, `quay.io`, and `localhost:5999` once they are listed, naming the
  host in the request, and ignores a `*` entry;
- it still sends plain HTTP to a listed `localhost` registry after the mirror answers 404;
- adding hosts and restarting took under a second and kept the build cache;
- it waited 585 seconds for a copy and then built;
- the scripts work when carried in the start command, also after a stop and a restart, once the channel
  is reopened;
- outdated copies can be removed as uid 1000; and
- `--platform linux/amd64` works from a public image the daemon holds only for arm64 (containerd store),
  while an image stored for arm64 only is used with the `InvalidBaseImagePlatform` warning.

A Linux host was not tried by hand; the integration job in CI covers it.

## Rollout

- A Docker builder whose start command differs from the current one is out of date and is replaced at
  the next provisioning. Each existing agent loses its build cache once.
- Images built before the upgrade can be used at once.
- Rolling back needs no migration: the format of saved files is unchanged. The older plugin keeps using an
  already replaced Docker builder, whose mirror answers 404 because no channel is open.
- The implementation updates `docs/ARCHITECTURE.md` and `docs/features/docker-access.md`, including
  the limits and non-goals above.

## UI Design

```text
ui-design: not-required
```

## Open questions

None.
