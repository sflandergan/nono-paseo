# 03 — Oversized daemon reply

**Objective:** A buffered daemon reply over the proxy's 32 MiB limit is answered with a message
that says so, not as "Docker daemon unreachable".

**Branch:** `feature/14-docker-access`.

**Findings:** F17 (low).

**Dependencies:** task 02.

**Files (modify):**
- `src/runtime-security/docker-access/docker-daemon-client.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/proxy-error-reply.ts`
- `test/runtime-security/docker-access/fake-docker-daemon.ts` (if it cannot yet send a large
  listing)
- `test/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.test.ts`

## The defect

`relayDaemonReply` reads a buffered reply with `collectBody(daemonResponse,
BUFFERED_RESPONSE_LIMIT_BYTES)` (`http-request-relay.ts:174-176`; limit 32 MiB in
`proxy-body.ts:10`). Over the limit, `collectBody` (`docker-daemon-client.ts:89-99`) throws a
plain `Error`; the rejection reaches `failRequest` (`http-request-relay.ts:54-64`), which sends
`unreachableReply` — status 502 and `nono-paseo: Docker daemon unreachable at <socket> (message
body exceeds … bytes)`. The daemon is reachable; the message misleads.

## Design

- In `docker-daemon-client.ts`, export a named error class for the limit (for example
  `DaemonReplyTooLargeError extends Error`, carrying the limit) and throw it from `collectBody`
  instead of a plain `Error`. (Task 06 renames `collectBody` to `readBody`; do not rename here.)
- In `proxy-error-reply.ts`, add `oversizedDaemonReplyReply(limitBytes)` — status 502, message
  `nono-paseo: Docker daemon reply exceeds the 32 MiB limit` (derive "32 MiB" from the limit) —
  and log a warning with the route name in `failRequest`'s caller path as today.
- In `failRequest`, when `error instanceof DaemonReplyTooLargeError` and headers were not sent,
  send that reply instead of `unreachableReply`.
- The upgrade path (`upgrade-request-relay.ts:165-169`) keeps its behaviour.

## Steps

- [ ] **Step 1: Failing test** in `docker-daemon-proxy.test.ts`: "a buffered daemon reply over
  the 32 MiB limit is rejected as too large, not as unreachable". Make the fake daemon answer
  `GET /volumes` (a buffered route) with a body over 32 MiB. Assert status 502 and the exact
  message `nono-paseo: Docker daemon reply exceeds the 32 MiB limit`. Run `pnpm test`; it fails.

- [ ] **Step 2: Implement** the design.

- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` all exit 0.

- [ ] **Step 4: Commit.**
  ```bash
  git add src/runtime-security/docker-access test/runtime-security/docker-access
  git commit -m "fix: report an oversized daemon reply as too large" \
    -m "A reply over the 32 MiB buffer limit was answered as 'Docker daemon unreachable', which sent users looking for a daemon problem that did not exist."
  ```
