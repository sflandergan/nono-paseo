# 02 — Upgrade routes and upgraded sockets

**Objective:** Only the routes that really switch protocols (container attach and exec start) can
be reached through an HTTP upgrade; upgraded sockets fail and close safely; a body the proxy
re-serialised is always sent as JSON.

**Branch:** `feature/14-docker-access`.

**Findings:** F1 (high), F5, O2.

**Dependencies:** task 01.

**Files (modify):**
- `src/runtime-security/docker-access/request-policy/docker-route-policy.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/exec-route-policies.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy.ts`
- `test/runtime-security/docker-access/fake-docker-daemon.ts`
- `test/runtime-security/docker-access/docker-daemon-proxy.test.ts`
- `test/runtime-security/docker-access/request-policy/docker-route-policies.test.ts`

## The defects

**F1.** Node emits the server's `upgrade` event for every request with `Connection: Upgrade` and
an `Upgrade` header, whatever its route. `handleUpgrade` (`docker-daemon-proxy.ts:411-449`) runs
the policy but never checks that the route is meant to upgrade. `pipeUpgrade` (`:458-491`)
forwards it with `Connection: Upgrade`; when the daemon answers with an ordinary reply, the
`response` handler (`:483-488`) writes the raw body back. It never applies the route policy's
`daemonResponse.headers`, `body`, or `changes`. So:
- `GET /v1.56/containers/json` with `Upgrade: tcp` returns every container's unfiltered row
  (labels, commands, bind-mount sources) instead of the filtered listing; `GET /volumes` exposes
  `Mountpoint` host paths; `/_ping` and `/version` lose the API version cap.
- `POST /containers/create`, `/networks/create`, `/volumes/create` sent the same way are created
  but never recorded, so archive never removes them.

**F5.** After an upgrade the proxy pipes the client socket and the daemon socket together but
registers no `error` listener on either. Node removes its own socket error handlers on upgrade, so
an `ECONNRESET` during `docker exec -it` can become an uncaught exception in the Paseo daemon
process (unverified; the fix is harmless either way). The `close` listeners are attached only in
the daemon's `upgrade` callback, so a client that leaves before the daemon answers leaves the
daemon request open.

**O2.** `forwardRequestHeaders` (`:505-522`) copies the client's `Content-Type` onto a body the
proxy re-serialised from strict JSON.

## Design

- `DockerRoutePolicy` gains `readonly upgrade?: true` with the doc comment "The route switches the
  connection to a raw stream (attach, exec start); only such routes accept an HTTP upgrade.
  Omitted: an upgrade request is denied." Set it on `container-attach`
  (`container-operation-route-policies.ts`, `containerOperationPolicy("container-attach", …)`) and
  `exec-start` (`exec-route-policies.ts`). No other route.
- `handleUpgrade`: right after a successful `matchDockerRoute`, if `matched.policy.upgrade !==
  true`, write a raw 403 reply `nono-paseo: <route name> does not accept a connection upgrade` and
  stop. Nothing reaches the daemon.
- `pipeUpgrade`: before calling `context.daemon.forward`, register on the client `socket`:
  `error` → log through `failUpgrade` and destroy; `close` → destroy the daemon request (and the
  daemon socket once it exists). In the daemon `upgrade` callback register `error` on
  `daemonSocket` → destroy both sockets, and `close` → destroy the client socket. A second destroy
  is harmless.
- `forwardRequestHeaders`: when `forwardBody !== null`, drop the client's `content-type` and set
  `content-type: application/json`.
- Registry invariant (test only): no route policy with `upgrade: true` defines
  `daemonResponse.body` or `daemonResponse.changes`, because the upgrade path relays replies raw.

## Steps

- [ ] **Step 1: Fake daemon.** Add an option to `fake-docker-daemon.ts` that makes it answer an
  upgrade request with an ordinary reply (status and JSON body) instead of `101`, and record when
  an upgraded socket closes (for example a `closedUpgrades` counter). Keep the default behaviour.

- [ ] **Step 2: Failing tests** in `docker-daemon-proxy.test.ts` (use the existing upgrade
  helpers, `Connection: Upgrade`, `Upgrade: tcp`):
  - "an upgrade request to a route that does not switch protocols is refused before the daemon":
    `GET /v1.56/containers/json` with upgrade headers → status 403, body message
    `nono-paseo: container-list does not accept a connection upgrade`, `daemon.upgrades` and the
    daemon's request log are empty.
  - "a container create sent as an upgrade is refused and nothing is created": same for
    `POST /v1.56/containers/create` with a valid body.
  - "an exec start the daemon answers without upgrading is relayed with the daemon's status":
    fake answers 404 `{"message":"no such exec"}` → the client receives 404 and that body.
  - "a client that resets an upgraded stream closes the daemon stream": after a successful exec
    start upgrade, destroy the client socket; the fake daemon's upgraded socket closes and the
    test process raises no uncaught exception (`process.once("uncaughtException")` guard that
    fails the test).
  - "an allowed JSON body is forwarded as application/json": a container create sent with
    `Content-Type: text/plain` reaches the fake daemon with `content-type: application/json`.
  In `docker-route-policies.test.ts`:
  - "only container-attach and exec-start accept an upgrade, and neither reshapes its reply":
    the set of route names with `upgrade === true` equals `["container-attach", "exec-start"]`
    and none of them has `daemonResponse?.body` or `daemonResponse?.changes`.
  Run `pnpm test`; the new tests fail.

- [ ] **Step 3: Implement** the design above.

- [ ] **Step 4: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`, `pnpm run
  format:check` all exit 0. The existing upgrade tests (exec start with body in `head`, stream
  bytes after the body, oversized body) still pass.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/runtime-security/docker-access test/runtime-security/docker-access
  git commit -m "fix: accept HTTP upgrades only on attach and exec start routes" \
    -m "Any request with an Upgrade header skipped reply filtering and object recording, so a container listing sent as an upgrade returned every container's unfiltered row. Upgraded sockets now handle errors and close together, and re-serialised bodies are sent as JSON."
  ```
