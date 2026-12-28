# Docker builder feature

The Docker builder runs an agent's BuildKit image builds in a per-agent rootless `moby/buildkit`
container, including using images from the host's Docker daemon as build bases. This plugin owns
the Docker builder, its provisioning, and its Docker image mirror; agents reach it through the
Docker daemon proxy described in the [Docker access feature description](docker-access.md).

## Docker builder (buildx)

- Image builds use BuildKit through the agent's own Docker builder: a rootless `moby/buildkit`
  container the plugin creates on the agent's behalf, which is one of the agent's Docker objects.
  buildx reaches it with a per-agent buildx configuration (`BUILDX_CONFIG`,
  `BUILDX_BUILDER=nono-paseo`) and an exec into that container. The daemon's own BuildKit
  (`/grpc`, `/session`) stays refused. The Docker builder is created and started when buildx
  inspects it or when the agent lists containers, stopped after 15 minutes without an exec
  connection, and removed on archive.

### Local images as build bases

Each Docker builder runs a Docker image mirror: a read-only registry on the container's loopback
address that serves images from the host's Docker daemon, so a Dockerfile can be `FROM` any image
in the daemon, under any name, without a registry. Names with a Docker registry host such as
`ghcr.io/me/app:dev` work too. BuildKit asks the mirror before the image's registry; the mirror
asks the plugin over the Docker image mirror channel, which the plugin opens when buildx inspects
the Docker builder. The plugin looks the name up in the daemon each time and copies the image into
the Docker builder on first use; copies of images without a name in the daemon are removed at a
later inspect. BuildKit reads its mirror configuration only at start and has no wildcard, so the
configuration lists `docker.io` and every registry host among the daemon's image names; the first
image on a new Docker registry host restarts the Docker builder before the build, keeping its build
cache. The restart waits until no exec connection into the Docker builder is open, so it is delayed
while a build runs and a build from that host fails as today until a later inspect. The mirror, the
channel, and the copies run as the Docker builder's non-root user (uid 1000), and the container's
security options, mounts, capabilities, and network stay unchanged. The scripts ship in the plugin
bundle (see [ADR 0011](../adr/0011-ship-container-scripts-in-the-plugin-bundle.md)); the decision
is recorded in [ADR 0010](../adr/0010-local-build-bases-through-docker-image-mirror.md). Docker 25
or newer is needed, whose image exports contain an OCI layout.

Limits:

- A local copy of a public image wins over the registry even with `--pull`, until `docker pull`
  refreshes it.
- An image stored for one platform is used for other platforms too, with BuildKit's
  `InvalidBaseImagePlatform` warning.
- `FROM` by digest works only from an existing copy in the Docker builder.
- Build results never loaded into the daemon, such as `--push` or `--output type=local`, are not
  found as build bases.
- Images built in one bake or Compose command need bake's `contexts` or Compose's
  `additional_contexts` to use each other as bases.

## Main Packages and Entry Points

- `src/runtime-security/docker-access/docker-builder/` — the Docker builder: its name and pinned
  image, container configuration and daemon calls, provisioning it, the idle watchdog, the
  per-agent buildx builder definition written at launch, and the plugin side of its Docker image
  mirror and channel.
- `src/runtime-security/docker-access/docker-builder/docker-builders.ts` — the place to start: the
  plugin-wide `DockerBuilders` that composes the pinned image, each agent's provisioning and Docker
  image mirror, and the idle watchdog.
- `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts` —
  the trigger: the proxy step that provisions the Docker builder when buildx inspects it or the
  agent lists containers, and makes its Docker image mirror ready on inspect.
- `src/docker/docker-image-mirror/` — the shell files that run inside the Docker builder: the
  mirror, its channel, image copy storage, copy removal, registry host list, and start script.

## Non-obvious Decisions

- [ADR 0004](../adr/0004-buildkit-through-per-agent-docker-builders.md) — BuildKit runs in a
  per-agent rootless Docker builder instead of through the daemon's `/grpc` and `/session`, which
  stay refused. The Docker builder runs with `seccomp=unconfined` and `apparmor=unconfined`
  (rootless BuildKit needs a user namespace) and nothing else widened; only the plugin sets those
  options, and agents still cannot request them. Agents also cannot exec into the Docker builder
  with an explicit `User` (`docker exec --user`/`-u` is refused), so it runs only as its default
  non-root user; an explicit `User` on an exec into the agent's other containers stays allowed.
  The legacy `POST /build` route is unchanged.
  There is no per-project enablement switch.
- [ADR 0006](../adr/0006-provision-docker-builder-on-container-list.md) — provision the Docker
  builder on the first container list as well as the first inspect, so `docker ps` shows it (and
  reduced listing rows carry `Created`).
- [ADR 0010](../adr/0010-local-build-bases-through-docker-image-mirror.md) — serve the host Docker
  daemon's images as build bases through a read-only Docker image mirror in the Docker builder,
  which asks the plugin over an exec channel, instead of the daemon's own BuildKit, a Docker
  socket, or a host registry.
- [ADR 0011](../adr/0011-ship-container-scripts-in-the-plugin-bundle.md) — ship the Docker image
  mirror's shell scripts in the plugin bundle as text and in the container's start command, instead
  of a custom image, a mount, or runtime file reads.
- A failed `docker buildx create` at launch is logged and the launch keeps `DOCKER_BUILDKIT=0`
  without the buildx grant or variables, so builds fall back to the legacy builder.
- Provisioning happens on the container inspect that buildx always makes before it connects and
  on a container list (`docker ps`): a failure on the inspect answers it with a 500 starting
  `nono-paseo: could not prepare the agent's Docker builder:` (visible on a direct inspect and in
  the plugin log), while buildx itself retries the failed inspect and then fails with a deadline
  error; a failure on a list is only logged with the same message, and the list still shows the
  daemon's containers without the Docker builder until a later provision succeeds.
- The Docker builder's idle time is 15 minutes; `NONO_PASEO_DOCKER_BUILDER_IDLE_MS` can override it.
  Clean Paseo shutdown does not stop Docker builders; at the next plugin start the idle watchdog of
  each running one of a live agent is started.
