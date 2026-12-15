# 04 — Unrecorded object changes and failure reasons

**Objective:** A successful daemon reply that cannot be read still records every object change
that does not need the reply, and leaves a warning for the rest; the reason a daemon is
unreachable reaches the client and the log; a failed load of the agent's Docker objects is
retried on the next opening.

**Branch:** `feature/14-docker-access`.

**Findings:** F3, F6.

**Dependencies:** tasks 01–03.

**Files (modify):**
- `src/runtime-security/docker-access/docker-daemon-proxy.ts`
- `src/runtime-security/docker-access/docker-object-resolution.ts` (only if its result type needs
  to carry the reason further; it already returns `{ reachable: false, reason }`)
- `src/runtime-security/docker-access/docker-daemon-client.ts`
- `src/runtime-security/docker-access/agent-docker-objects-file.ts`
- `test/runtime-security/docker-access/docker-daemon-proxy.test.ts`
- `test/runtime-security/docker-access/agent-docker-objects-file.test.ts`
- `test/runtime-security/docker-access/fake-docker-daemon.ts` (a reply override, if missing)

## The defects

**F3.** `relayResponse` (`docker-daemon-proxy.ts:306-309`) collects a buffered reply with a
32 MiB limit, then applies `changes` for a 2xx status. If `collectBody` throws (limit, dropped
connection), `applyObjectChanges` never runs: the client gets a 502 while the daemon may already
have created the object, which archive then never removes. If the 2xx body is not JSON,
`containerCreateChanges` (`container-create-policy.ts`) records no container, while it still
records the reserved anonymous volumes.

**F6.**
- `agentDockerObjectsFiles(...).load` caches the promise per agent (`agent-docker-objects-file.ts:44-53`).
  A rejected promise (for example a failed `mkdir`) stays cached, so that agent opens without
  Docker access until the plugin restarts, and archive rejects the same way.
- `resolveDockerObjectReferences` returns `{ reachable: false, reason }`, but `decideIncoming`
  maps it to `unreachable(context)` (`docker-daemon-proxy.ts:155, 159, 532-538`), which drops the
  reason; nothing is logged. A failed `/_ping` in `newestApiVersion` is silent too.
- `listAgentIds` reads each file with `.catch(() => "")` (`:93`), so the warning never says why.

## Design

- **F3.** In `relayResponse`, for a 2xx status on a route with `changes`:
  - if collecting the body fails, apply `changes(null, context)` before reporting the failure, and
    log `nono-paseo: <route name> succeeded (status <n>) but its reply could not be read
    (<reason>); an object it created may not be recorded`;
  - if the body is not JSON, apply `changes(null, context)` and log the same warning with
    `its reply was not JSON`.
  `changes(null, …)` already records reserved volumes and path-based removals; it records no
  container or network it cannot identify. Non-2xx replies stay unchanged.
- **F6.**
  - `load`: when the cached promise rejects, remove it from the cache (only if the cache still
    holds that same promise), so the next call retries.
  - `unreachable(context, reason)`: the client message becomes
    `nono-paseo: Docker daemon unreachable at <socket> (<reason>)`, and the proxy logs the same
    text. `newestApiVersion` returns the reason alongside a `null` version (for example
    `{ version: null, reason }`) so a failed `/_ping` is reported the same way.
  - `listAgentIds`: a read failure is logged with `describeError(error)`; a file that reads but
    does not parse keeps today's message.

## Steps

- [ ] **Step 1: Failing tests.**
  - `docker-daemon-proxy.test.ts`:
    - "a container create whose successful reply is not JSON still records its anonymous
      volumes": fake daemon answers `201` with body `created` for a create with one anonymous
      volume → the agent's objects contain the generated volume name.
    - "a container create whose successful reply breaks off still records its anonymous volumes":
      fake daemon writes the 201 head and part of the body, then destroys the socket → same
      assertion.
    - "an unreachable daemon is reported with its reason": point the proxy at a missing socket →
      status 502 and the message contains `ENOENT` (or the platform's connect error code) after
      `Docker daemon unreachable at`.
  - `agent-docker-objects-file.test.ts`:
    - "a load that failed is retried on the next call": make `<home>/nono-paseo/docker/agents` a
      regular file so the first `load` rejects; remove it; the second `load` resolves with empty
      objects.
  Run `pnpm test`; the new tests fail.

- [ ] **Step 2: Implement** the design.

- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0.

- [ ] **Step 4: Commit** (two commits; stage only each change's files):
  ```bash
  git commit -m "fix: record object changes when a successful daemon reply cannot be read" \
    -m "A create the daemon confirmed but whose reply broke off or was not JSON recorded nothing, so archive never removed what it had created."
  git commit -m "fix: report why the Docker daemon is unreachable and retry failed loads" \
    -m "Daemon connection reasons were dropped before reaching the client or the log, and one failed load of an agent's Docker objects disabled Docker access for that agent until restart."
  ```
