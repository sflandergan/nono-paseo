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
proxy, the Docker request policy, and the agent's Docker objects. The agent's Docker builder and
local images as build bases are in the [Docker builder feature description](docker-builder.md). The Linux
raw-socket bypass gap is documented in
[ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md).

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
- `src/runtime-security/docker-access/docker-client-configuration.ts` — prepares each agent's
  Docker client configuration directory and its compose/buildx Docker CLI plugin links.
- `src/runtime-security/docker-access/docker-workspace-mounts/` — the workspace directory
  identity, the mount permission, host bind source resolution, and the Docker workspace volume.

## Non-obvious Decisions

- [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md) — mediate Docker access through
  a per-agent Docker daemon proxy instead of granting the raw socket: on macOS the sandbox already
  cannot reach the daemon socket, and on Linux the remaining raw-socket gap predates the feature
  and is out of scope.
- [ADR 0007](../adr/0007-docker-cli-plugins-through-per-agent-client-configuration.md) — expose
  the host's compose and buildx Docker CLI plugins through per-agent Docker client configuration
  directories instead of granting `~/.docker/cli-plugins` or plugin directories, so plugin
  discovery follows the host CLI's own resolution on every layout (Docker Desktop, Homebrew,
  Linux system directories).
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
