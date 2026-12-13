# Docker access feature map

Docker access lets a covered agent use the host Docker daemon (the `docker` CLI and
Testcontainers-style libraries) without the daemon becoming a way around nono's file access. A
per-agent Docker daemon proxy runs in the Paseo daemon process on a plugin-owned unix socket under
`<PASEO_HOME>/nono-paseo/docker/`; covered launches receive a connect-only grant for that socket
and `DOCKER_HOST` pointing at it, and the proxy is the only path to the daemon. It is default-deny:
request bodies are parsed strictly (every repeated key is refused, including equal values, along
with case-variant keys and unreviewed fields) and re-serialised before forwarding, host bind mounts
and privileged/host-namespace containers are refused, every container and network reference is
resolved to its full ID through the daemon before the check, and operations are restricted to the
agent's Docker objects (containers, networks, and volumes created through its proxy; an exec
instance belongs to whoever owns its container), which persist across openings and are removed on
archive.
When no usable daemon socket exists the launch proceeds without Docker access. Paseo owns agent
lifecycle, nono owns sandbox enforcement, and this plugin owns the Docker daemon proxy, the Docker
request policy, and the agent's Docker objects. The Linux raw-socket bypass gap is documented in
[ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md).

## Main Packages and Entry Points

- `src/index.server.ts` — registers the `agent.open.before` and `agent.archive.after` hooks,
  composes Docker access and profile application, and returns the cleanup that closes every Docker
  daemon proxy listener.
- `src/runtime-security/` — `agent-id.ts`, `covered-provider.ts`, and `error-description.ts`, with
  `profile-application/` beside them.
- `src/runtime-security/docker-access/` — Docker access lifecycle (`docker-access.ts`); the Docker
  daemon proxy and its daemon transport (`docker-daemon-proxy.ts`, `docker-daemon-client.ts`, and
  endpoint resolution in `docker-endpoint.ts`); the Docker request policy
  (`docker-request-policy.ts`, `docker-routes.ts`, `docker-policy-decision.ts`,
  `allowed-fields.ts`, `docker-object-resolution.ts`, `owner-label.ts`, and `policy/` for
  containers, exec instances, networks, volumes, images, and daemon info); the agent Docker objects
  (`agent-docker-objects.ts`) and the file that keeps them (`agent-docker-objects-file.ts`); strict
  request-body parsing (`strict-json.ts`); response handling (`docker-response-handling.ts`);
  logging (`docker-access-logger.ts`); and the value objects (`docker-object-id.ts`,
  `docker-object-reference.ts`, `volume-name.ts`, `docker-api-version.ts`, `unix-socket-path.ts`,
  `agent-path-key.ts`).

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
- Streamed responses are piped to the client with their headers flushed immediately; only routes
  whose body must be recorded, filtered, or version-capped are collected whole. A held wait
  response therefore does not deadlock, and `docker run` completes.
- A checked upgrade request body can arrive in Node's `head` buffer after the headers instead of on
  the request stream; the proxy reads both, bounded by `Content-Length`, so exec and attach bodies
  are validated before the stream is piped to the daemon.
