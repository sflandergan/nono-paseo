# 08 — Docker daemon proxy and daemon client

**Objective:** The Docker daemon proxy only mediates (read request → ask the policy → forward → apply the object kind's response handling → reply), all daemon calls go through one daemon client, and the forwarding and upgrade paths are documented.

**Branch:** `feature/14-docker-access`.

**Findings:** F2 (response handling with object kinds), F3 (`Handling`, `Reply`, `Exchange`), F4, F5 (`describeError`), F7 (wiring); feedback T-plan05:355/383.

**Dependencies:** task 07.

## Target modules (`src/runtime-security/docker-access/`)

| Module | Owns | Takes over from |
|---|---|---|
| `docker-daemon-proxy.ts` | `startDockerDaemonProxy({ socketPath: UnixSocketPath, daemon: DockerDaemonClient, objects: AgentDockerObjects, logger })` → `DockerDaemonProxy { socketPath; close() }`; HTTP server, request reading, forwarding, upgrade relay, refusal replies | `proxy.ts` |
| `docker-response-handling.ts` | One table from `RouteKind` to the object kind's response handler (filter body, update the agent's Docker objects after a 2xx, cap advertised API version); hop-by-hop headers | `proxy-responses.ts` (dispatch only; per-kind logic already lives in `policy/*.ts` after task 07) |
| `docker-daemon-client.ts` | `DockerDaemonClient` bound to the daemon's `UnixSocketPath`: `requestJson(method, path, body?)`, `newestApiVersion(): Promise<DockerApiVersion \| null>`, `forward(...)` options for the proxy; response size limit, timeout | `upstream.ts` |
| `docker-endpoint.ts` | Returns `UnixSocketPath` for the daemon socket or the reason Docker access is unavailable | unchanged role; adopt value objects |
| `error-description.ts` (or reuse an existing helper in `profile-application/` if one exists) | The single `describeError` | duplicated in `agent-docker-resources.ts` and `upstream.ts` |

Delete (`git rm`) `proxy.ts`, `proxy-responses.ts`, `upstream.ts`. Rename tests:
`proxy.test.ts` → `docker-daemon-proxy.test.ts` (`git mv`), keeping every assertion.

## Rules

- **Names:** the in-flight request after an allow is a `ForwardedDockerRequest` (not `Exchange`);
  the proxy's answer without the daemon is a `ProxyRefusal` (not `Reply`/`Handling`); the proxy's
  internal state object is not named "state" and holds no logger function — the logger is a
  `DockerAccessLogger` (from task 04) passed in.
- **Anonymous volumes (F7):** after an allow that asks for anonymous volume names, the proxy calls
  `objects.reserveAnonymousVolumeName()` once per slot, completes the body, and after a successful
  create adds the container and the volumes (today's order and behaviour).
- **Intent comments (T-plan05):** a short comment on the forwarding function explains why bodies
  are re-serialised (the daemon must receive exactly what was checked) and why stream bodies are
  piped (build contexts and archives are not JSON and are not inspected); a short comment on the
  upgrade path explains that `docker attach`/`exec start` switch the HTTP connection to a raw
  bidirectional stream, so after the daemon accepts the upgrade the two sockets are joined, and
  bytes the client sent after the body are passed on first. Keep the existing comment about
  flushing headers for held responses.
- No identifier, version, or socket path is a raw `string` in any signature (task 03 rule).

## Steps

- [x] **Step 1:** Move/rename tests (`git mv proxy.test.ts docker-daemon-proxy.test.ts`); update
  imports to the new API; failing.
- [x] **Step 2:** Implement the modules; move per-kind response logic calls into the table.
- [x] **Step 3:** `git rm` the old modules.
  `grep -rnE "\bExchange\b|\bHandling\b|upstreamJsonRequest|startDockerProxy\b|DockerProxyHandle" src test` prints nothing.
  `grep -rn "function describeError" src` prints exactly one match.
- [x] **Step 4: Audit.** Exported declarations documented; no function body over 40 lines (today's
  `readUpgradeBody` must stay under or be split).
- [x] **Step 5: Verify.** `pnpm run typecheck`, `pnpm test` exit 0.
- [x] **Step 6: Commit.**
  ```bash
  git add -A src test
  git commit -m "refactor: separate the Docker daemon proxy from the daemon client"
  ```
