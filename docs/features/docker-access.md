# Docker access feature map

Docker access lets an agent of a supported provider use the host Docker daemon (the `docker` CLI
and Testcontainers-style libraries) without the daemon becoming a way around nono's file access.

- A per-agent Docker daemon proxy runs in the Paseo daemon process on a plugin-owned unix socket
  under `<PASEO_HOME>/nono-paseo/docker/`; each launch receives a connect-only grant for that
  socket and `DOCKER_HOST` pointing at it, and the proxy is the only path to the daemon.
- The proxy is default-deny.
- Request bodies are parsed strictly (every repeated key is refused, including equal values, along
  with case-variant keys and unknown fields) and re-serialised before forwarding.
- No host bind mounts or privileged containers (nor added capabilities, devices, or host
  namespaces).
- Every container and network reference is resolved to its full ID through the daemon before the
  check.
- Operations are restricted to the agent's Docker objects (containers, networks, and volumes
  created through its proxy; an exec instance belongs to whoever owns its container), which persist
  across openings and are removed on archive.
- When no usable daemon socket exists the launch proceeds without Docker access.

Paseo owns agent lifecycle, nono owns sandbox enforcement, and this plugin owns the Docker daemon
proxy, the Docker request policy, and the agent's Docker objects. The Linux raw-socket bypass gap is
documented in [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md).

## Main Packages and Entry Points

- `src/index.server.ts` — registers the `agent.open.before` and `agent.archive.after` hooks,
  composes Docker access and profile application, and returns the cleanup that closes every Docker
  daemon proxy listener.
- `src/runtime-security/docker-access/docker-access.ts` — the Docker access lifecycle: opens an
  agent's Docker daemon proxy on launch and removes its Docker objects on archive.
- `src/runtime-security/docker-access/docker-daemon-proxy/` — the per-agent Docker daemon proxy and
  its request and upgrade relays.
- `src/runtime-security/docker-access/request-policy/` — the default-deny Docker request policy and
  its route and field policies.
- `src/runtime-security/docker-access/agent-docker-objects.ts` — an agent's Docker objects and the
  anonymous volume names it reserved.
- `src/runtime-security/docker-access/agent-docker-objects-file.ts` — saves each agent's Docker
  objects under `<PASEO_HOME>/nono-paseo/docker/agents/` so they survive openings and plugin
  restarts.

## Non-obvious Decisions

- [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md) — mediate Docker access through
  a per-agent Docker daemon proxy instead of granting the raw socket: on macOS the sandbox already
  cannot reach the daemon socket, and on Linux the remaining raw-socket gap predates the feature
  and is out of scope.
- Only the legacy builder is supported; BuildKit (`/session`, `/grpc`) is refused (#20), and there
  is no per-project enablement switch (#19).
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
