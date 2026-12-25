# Docker access feature map

Docker access lets an agent of a supported provider use the host Docker daemon (the `docker` CLI
and Testcontainers-style libraries) without the daemon becoming a way around nono's file access.

- A per-agent Docker daemon proxy runs in the Paseo daemon process on a plugin-owned unix socket
  under `<PASEO_HOME>/nono-paseo/docker/`; each launch receives a connect-only grant for that
  socket and `DOCKER_HOST` pointing at it, and the proxy is the only path to the daemon.
- The proxy is default-deny.
- Request bodies are parsed strictly (every repeated key is refused, including equal values, along
  with case-variant keys and unknown fields) and re-serialised before forwarding.
- Docker workspace mounts are the only host bind mounts; no privileged containers, added
  capabilities, devices, or host namespaces. Whether an agent may use them is checked each time
  Paseo opens it and never prevents it from opening; Docker 26 or newer is needed.
- Every container and network reference is resolved to its full ID through the daemon before the
  check.
- Operations are restricted to the agent's Docker objects (containers, networks, and volumes
  created through its proxy; an exec instance belongs to whoever owns its container), which persist
  across openings and are removed on archive.
- Supported Compose lifecycle for projects built only from the agent's Docker objects:
  `up -d --wait`, `ps`, `port`, `logs`, `build`, and `down --volumes --remove-orphans`. Bind
  mounts inside the workspace directory work, including file-backed `secrets:` and `configs:`;
  mounts outside it, privileged containers, and the other refusals above still apply. Inspecting
  or removing a volume that does not exist answers 404
  `no such volume`, so Compose can create named volumes.
- When no usable daemon socket exists the launch proceeds without Docker access.

Paseo owns agent lifecycle, nono owns sandbox enforcement, and this plugin owns the Docker daemon
proxy, the Docker request policy, and the agent's Docker objects. The Linux raw-socket bypass gap is
documented in [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md).

## Docker builder (buildx)

- Image builds use BuildKit through the agent's own Docker builder: a rootless `moby/buildkit`
  container the plugin creates on the agent's behalf, which is one of the agent's Docker objects.
  buildx reaches it with a per-agent buildx configuration (`BUILDX_CONFIG`, `BUILDX_BUILDER=
  nono-paseo`) and an exec into that container. The daemon's own BuildKit (`/grpc`, `/session`)
  stays refused. The Docker builder is created and started when buildx inspects it or when the
  agent lists containers, stopped after 15 minutes without an exec connection, and removed on
  archive.
- When `docker buildx create` fails at launch, the launch keeps `DOCKER_BUILDKIT=0` and gets no
  buildx variables, so builds use the legacy builder.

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

## Docker client configuration

- Each opening of an agent with Docker access gets a Docker client configuration directory
  (`docker-config/` beside `buildx/`), recreated read-write and named by `DOCKER_CONFIG`
  independently of the buildx builder definition.
- The host Docker CLI's compose and buildx Docker CLI plugins are linked at their real files with
  read-only file grants; no other Docker CLI plugin and nothing under the host's `~/.docker` is
  exposed, and host-side Docker CLI runs never use a per-agent `DOCKER_CONFIG`. A Docker CLI plugin
  that cannot be linked is logged with its cause (not reported, reported by the host CLI with its
  own error, reported without a path, or unresolvable) and never refuses the launch; a failed
  listing logs a warning and leaves no links.
- Each opening saves the agent's Docker objects file first, and archive removes the directory,
  keeping that file when removal fails so the next plugin start retries.

## Main Packages and Entry Points

- `src/index.server.ts` — registers the `agent.open.before` and `agent.archive.after` hooks,
  composes Docker access and profile application, and returns the cleanup that closes every Docker
  daemon proxy listener.
- `src/runtime-security/docker-access/docker-access.ts` — the Docker access lifecycle: opens an
  agent's Docker daemon proxy on launch and removes its Docker objects on archive.
- `src/runtime-security/docker-access/agent-launch-docker-access.ts` — what Docker access gives
  one launch: the proxy socket, the buildx builder definition, and the Docker client configuration
  directory with its linked Docker CLI plugin files.
- `src/runtime-security/docker-access/docker-daemon-proxy/` — the per-agent Docker daemon proxy and
  its request and upgrade relays.
- `src/runtime-security/docker-access/request-policy/` — the default-deny Docker request policy and
  its route and field policies.
- `src/runtime-security/docker-access/agent-docker-objects.ts` — an agent's Docker objects and the
  anonymous volume names it reserved, outside the agent's reach: its workspace directory identity
  and Docker workspace volume.
- `src/runtime-security/docker-access/agent-docker-objects-file.ts` — saves each agent's Docker
  objects under `<PASEO_HOME>/nono-paseo/docker/agents/` so they survive openings and plugin
  restarts.
- `src/runtime-security/docker-access/saved-agent-docker-objects.ts` — the format of that saved
  file.
- `src/runtime-security/docker-access/docker-image-name.ts` — the full `DockerImageName` and
  `DockerRegistryHost` value objects and their rules.
- `src/runtime-security/docker-access/docker-image-id.ts` — the `DockerImageId` value object.
- `src/runtime-security/docker-access/docker-image-lookup.ts` — looks up an image name in the
  daemon and lists the daemon's images.
- `src/runtime-security/docker-access/docker-raw-stream.ts` — reads Docker's raw exec output
  stream format.
- `src/runtime-security/docker-access/text-lines.ts` — splits untrusted byte streams into bounded
  lines.
- `src/runtime-security/docker-access/docker-builder/` — the Docker builder: its name and pinned
  image, container configuration and daemon calls, provisioning it, the idle watchdog, the
  plugin-wide `DockerBuilders`, and the per-agent buildx builder definition written at launch.
- `src/runtime-security/docker-access/docker-builder/docker-builder-exec.ts` — runs the plugin's
  own commands in a Docker builder as its default user.
- `src/runtime-security/docker-access/docker-builder/docker-image-copy.ts` — copies a daemon image
  into a Docker builder.
- `src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts` — the plugin's side of
  an agent's Docker image mirror: makes it ready before a build and provides the images it asks
  for.
- `src/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.ts` — the Docker
  image mirror channel: validates image requests and answers whether an image is ready to serve.
- `src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts` — builds the
  Docker builder's start script and the commands for the shell scripts.
- `src/docker/docker-image-mirror/` — the shell files that run inside the Docker builder: the
  mirror, its channel, image copy storage, copy removal, registry host list, and start script.
- `src/runtime-security/docker-access/docker-client-configuration.ts` — prepares each agent's
  Docker client configuration directory and its compose/buildx Docker CLI plugin links.
- `src/runtime-security/docker-access/docker-cli-plugins.ts` — lists the host CLI's Docker CLI
  plugins through `docker info` and selects compose and buildx.
- `src/runtime-security/profile-application/file-path.ts` — the `FilePath` value object for
  Docker CLI plugin files.
- `src/runtime-security/profile-application/profile-scope.ts` — resolves the directory scope
  shared by profile application and the mount permission check.
- `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts` —
  the proxy step that provisions the Docker builder when buildx inspects it or the agent lists
  containers, and makes its Docker image mirror ready on inspect.
- `src/runtime-security/docker-access/docker-workspace-mounts/` — the workspace directory
  identity, the mount permission, host bind source resolution, and the Docker workspace volume.
- `src/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-requests.ts` and
  `docker-workspace-mount-replies.ts` — the proxy's steps before forwarding and on replies.

## Non-obvious Decisions

- [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md) — mediate Docker access through
  a per-agent Docker daemon proxy instead of granting the raw socket: on macOS the sandbox already
  cannot reach the daemon socket, and on Linux the remaining raw-socket gap predates the feature
  and is out of scope.
- [ADR 0004](../adr/0004-buildkit-through-per-agent-docker-builders.md) — BuildKit runs in a
  per-agent rootless Docker builder instead of through the daemon's `/grpc` and `/session`, which
  stay refused. The Docker builder runs with `seccomp=unconfined` and `apparmor=unconfined`
  (rootless BuildKit needs a user namespace) and nothing else widened; only the plugin sets those
  options, and agents still cannot request them. The legacy `POST /build` route is unchanged.
  There is no per-project enablement
  switch (#19).
- [ADR 0007](../adr/0007-docker-cli-plugins-through-per-agent-client-configuration.md) — expose
  the host's compose and buildx Docker CLI plugins through per-agent Docker client configuration
  directories instead of granting `~/.docker/cli-plugins` or plugin directories, so plugin
  discovery follows the host CLI's own resolution on every layout (Docker Desktop, Homebrew,
  Linux system directories).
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
  without the buildx grant, so builds fall back to the legacy builder.
- Provisioning happens on the container inspect that buildx always makes before it connects and
  on a container list (`docker ps`): a failure on the inspect answers it with a 500 starting
  `nono-paseo: could not prepare the agent's Docker builder:` (visible on a direct inspect and in
  the plugin log), while buildx itself retries the failed inspect and then fails with a deadline
  error; a failure on a list is only logged with the same message, and the list still shows the
  daemon's containers without the Docker builder until a later provision succeeds.
- The Docker builder's idle time is 15 minutes; `NONO_PASEO_DOCKER_BUILDER_IDLE_MS` can override it.
  Clean Paseo shutdown does not stop Docker builders; at the next plugin start the idle watchdog of
  each running one of a live agent is started.
- Anonymous volumes become generated agent volumes (`nono-paseo-<hash>-anon-<n>`) instead of being
  refused or left untracked, so archive cleanup finds them.
- The proxy advertises at most the reviewed Docker API version (1.56) and only the legacy builder;
  requests are forwarded at the client's version when it is not newer, otherwise refused.
- The proxy keeps listening from the agent's first opening until it is archived; there is no close
  hook.
- Failed proxy setup never refuses a launch: the agent opens without Docker access and the reason
  is logged.
- Long-running replies such as `docker wait` and log streams are passed through as they arrive;
  only replies the proxy must filter or record are read in full first.
- For `docker exec` and `docker attach`, the proxy checks the request body before it connects the
  client to the daemon, even when the body arrives together with the request headers.
- [ADR 0008](../adr/0008-docker-workspace-mounts-through-volume-subpaths.md) — host bind mounts
  are limited to the workspace directory and served through volume subpaths, so a symlink inside it
  cannot lead the daemon outside.
