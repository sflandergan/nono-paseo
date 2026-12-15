# 02 — Streamed reply teardown

**Objective:** When a client disconnects before a piped reply or a piped request body finishes,
the proxy ends its daemon request and reply, so held and endless streams do not leak daemon
connections in the Paseo daemon process.

**Branch:** `feature/14-docker-access`.

**Findings:** F2 (medium).

**Dependencies:** task 01.

**Files (modify):**
- `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts`
- `test/runtime-security/docker-access/fake-docker-daemon.ts`
- `test/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.test.ts`

## The defect

`forwardRequest` (`http-request-relay.ts:94-118`) pipes a stream body with
`req.pipe(daemonRequest)` (`:116`). `relayDaemonReply` (`:125-141`) pipes an unbuffered reply with
`daemonResponse.pipe(res)` (`:140`). Nothing listens for the client response closing early.
`pipe` unpipes on destination close but does not destroy the source, so when a client aborts
`docker events` (never ends), `docker logs -f`, or `docker wait`, the daemon request and its socket
stay open until the daemon ends them. Repeating it accumulates daemon connections.

## Design

- In `forwardRequest`, once `daemonRequest` exists: `res.on("close", …)` — if `res.writableFinished`
  is false, destroy `daemonRequest` (which also ends a piped daemon response). Do not log this as
  a failure: a client leaving is normal.
- Make sure the resulting `daemonRequest` `error` (`ECONNRESET`/abort) does not produce a warning
  or a reply: `failRequest` must not run for an abort the proxy caused. Use a local flag or check
  `res.destroyed`/`res.writableEnded` before calling `failRequest`.
- Buffered routes are unaffected apart from the same teardown.

## Steps

- [ ] **Step 1: Fake daemon.** Expose a count of held container-wait responses whose connection
  closed (for example `closedHeldWaits`), next to the existing held-wait support
  (`holdContainerWait`, `fake-docker-daemon.ts:231`).

- [ ] **Step 2: Failing test** in `docker-daemon-proxy.test.ts`: "a client that leaves a held
  wait reply closes the daemon request". Create an agent container, send
  `POST /v1.56/containers/{name}/wait` on a raw connection, wait until the headers arrive, destroy
  the client socket, and assert that the fake daemon sees its held response close (poll with the
  file's `withTimeout` helper) and that no warning was logged. Run `pnpm test`; it fails.

- [ ] **Step 3: Implement** the design.

- [ ] **Step 4: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` all exit 0. "a wait reply's headers reach the client before the daemon
  sends its body" still passes.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/runtime-security/docker-access/docker-daemon-proxy test/runtime-security/docker-access
  git commit -m "fix: end the daemon request when a client leaves a streamed reply" \
    -m "Aborted docker events, logs -f, and wait calls kept their daemon connection open, so repeated aborts leaked connections in the Paseo daemon process."
  ```
