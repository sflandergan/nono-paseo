# 01 — Upgrade socket guarded from arrival

**Objective:** The client socket of an HTTP upgrade has `error` and `close` handling from the
moment the proxy receives it, so a client that resets or leaves while its request is being read
and judged neither crashes the Paseo daemon process nor leaves a daemon stream open.

**Branch:** `feature/14-docker-access`.

**Findings:** F1 (high, plausible).

**Dependencies:** none.

**Files (modify):**
- `src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts` (only if the
  listener is attached in the server's `upgrade` handler)
- `test/runtime-security/docker-access/fake-docker-daemon.ts` (only if a delay hook is needed)
- `test/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.test.ts`

## The defect

`relayUpgradeRequest` (`upgrade-request-relay.ts:31-50`) awaits `readUpgradeRequestBody` (`:45`)
and `decideRequest` (`:47`; up to two daemon calls of up to 15 s each: the `/_ping` version lookup
and object resolution). Only afterwards does `joinUpgradedStreams` attach
`socket.on("error", …)` and `socket.on("close", …)` (`:151-155`). Node's HTTP server removes its
own socket `error` handler when it hands a socket to the `upgrade` event; the proxy's `track`
(`docker-daemon-proxy.ts:77-80`) adds only a `close` listener. So:

- An `ECONNRESET` on the client socket during the awaits emits `error` with no listener — an
  uncaught exception in the Paseo daemon process (unverified at runtime).
- A client `close` during the awaits is missed; `joinUpgradedStreams` still forwards the request
  and opens the daemon stream, which nothing closes until the daemon ends it.

## Design

- Attach the client socket's `error` handler (log through `failUpgrade`, which destroys the
  socket) as the first action of `relayUpgradeRequest`, before any `await`.
- Track whether the client socket has closed. After the awaits, if the socket is destroyed or
  closed, stop without calling `context.daemon.forward`.
- `joinUpgradedStreams` keeps its `close` handler that destroys the daemon request and daemon
  socket, but must not add a second `error` handler.
- Keep all reply behaviour and statuses unchanged.

## Steps

- [ ] **Step 1: Failing test** in `docker-daemon-proxy.test.ts`: "a client that leaves while its
  exec start is being checked never opens a daemon stream". Create an agent container and an exec
  instance through the proxy. Make the daemon's next object lookup slow (add a fake-daemon option
  that delays its `GET /exec/{id}/json` reply until released, if none exists). Send an exec start
  upgrade on a raw connection, destroy the client socket with an error
  (`socket.destroy(new Error("reset"))` or `socket.resetAndDestroy()`), then release the lookup.
  Assert: `fakeDaemon.upgrades` stays empty and the test process sees no uncaught exception (guard
  with `process.once("uncaughtException", …)` that fails the test, removed in `t.after`). Run
  `pnpm test` and record whether it fails before the fix (see the plan's risks).

- [ ] **Step 2: Implement** the design.

- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` all exit 0. Existing upgrade tests still pass.

- [ ] **Step 4: Commit.**
  ```bash
  git add src/runtime-security/docker-access/docker-daemon-proxy test/runtime-security/docker-access
  git commit -m "fix: guard an upgrade's client socket while its request is checked" \
    -m "The socket had no error or close handling until the daemon was contacted, so a client reset during the check could crash the Paseo daemon and a client that left still got a daemon stream opened."
  ```
