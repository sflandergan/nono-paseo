# Docker access feature map

Docker access lets a covered OpenCode agent use the host Docker daemon (the `docker` CLI and
Testcontainers-style libraries) without the daemon becoming a way around nono's file access. A
per-agent filtering proxy runs in the Paseo daemon process on a plugin-owned unix socket under
`<PASEO_HOME>/nono-paseo/docker/`; covered launches receive a connect-only grant for that socket
and `DOCKER_HOST` pointing at it, and the proxy is the only path to the daemon. It is default-deny:
checked bodies are parsed strictly (duplicate and case-variant keys and unreviewed fields are
refused) and re-serialised before forwarding, host bind mounts and privileged/host-namespace
containers are refused, every container and network name is resolved to its full ID through the
daemon before the check, and operations are restricted to agent Docker resources (containers,
execs, networks, and volumes the agent created through its proxy), which persist across openings
and are removed on archive. When no usable daemon socket exists the launch proceeds without Docker
access. Paseo owns agent lifecycle, nono owns sandbox enforcement, and this plugin owns the proxy,
the policy, and the agent Docker resource records. The Linux raw-socket bypass gap is documented in
the README and tracked in issue #21.

## Main Packages and Entry Points

- `src/index.server.ts` — registers the `agent.open.before` and `agent.archive.after` hooks and
  returns the cleanup that closes every proxy listener.
- `src/runtime-security/container-access/` — Docker access: daemon endpoint resolution
  (`docker-endpoint.ts`), agent Docker resource records (`agent-docker-resources.ts`), the pure
  request policy (`policy.ts` with `routes.ts`, `checked-json.ts`, `docker-api-version.ts`,
  `decisions.ts`, `field-rules.ts`, `general-rules.ts`, `references.ts`, `create-rules.ts`,
  `resource-rules.ts`, `listing-filters.ts`), the unix-socket HTTP proxy (`proxy.ts`,
  `upstream.ts`, `reference-resolution.ts`, `proxy-responses.ts`), and lifecycle wiring
  (`container-access.ts`).

## Non-obvious Decisions

- [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md) — mediate Docker access through
  a per-agent filtering proxy instead of granting the raw socket: on macOS the sandbox already
  cannot reach the daemon socket, and on Linux the remaining raw-socket gap predates the feature
  and is tracked separately (#21).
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
