# 08 — Docker daemon proxy split

**Objective:** The Docker daemon proxy is split by concern, each request path reads as a short
sequence of named steps, and its names match the glossary.

**Branch:** `feature/14-docker-access`.

**Findings:** F9 (threads 4921496535, 4921507952, 4921520918, 4921530820).

**Dependencies:** tasks 01–07. No behaviour change: the full unit suite stays green.

**Files:**
- split `src/runtime-security/docker-access/docker-daemon-proxy.ts` into the folder
  `src/runtime-security/docker-access/docker-daemon-proxy/` (files below)
- move `test/runtime-security/docker-access/docker-daemon-proxy.test.ts` to
  `test/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.test.ts`
  (`git mv`), and add `test/runtime-security/docker-access/docker-daemon-proxy/*.test.ts` to the
  `test` script in `package.json`
- update importers (`grep -rn "docker-daemon-proxy" src test --include=*.ts`)

## The defects (operator threads)

- The file is 594 lines and holds the server lifecycle, the decision for one request, plain HTTP
  relay, upgrade relay, header copying, and error replies.
- `decideIncoming` (`:148`): "incoming" says nothing; it decides the request.
- `ProxyRefusal` and `refusal(denial)` (`:88, :204, :524`): the glossary's outcome is a **deny**;
  "refusal" adds a second word, and the same type also carries "daemon unreachable". It is the
  proxy's own error reply.
- `handleRequest` (`:194`) inlines body reading, the oversized-body reply, the decision, and
  forwarding.

## Design

| File in `docker-daemon-proxy/` | Owns |
|---|---|
| `docker-daemon-proxy.ts` | `DockerDaemonProxyOptions`, `DockerDaemonProxy`, `startDockerDaemonProxy`, listening, socket tracking, closing |
| `docker-request-decision.ts` | `decideRequest` (daemon version → read → resolve → judge → reserve anonymous volume names), the forwarded-request type |
| `http-request-relay.ts` | `relayHttpRequest` (was `handleRequest`), body reading, `forwardRequest`, `relayDaemonReply` (was `relayResponse`), `applyObjectChanges` |
| `upgrade-request-relay.ts` | `relayUpgradeRequest` (was `handleUpgrade`), `readUpgradeBody`, `joinUpgradedStreams` (was `pipeUpgrade`) |
| `proxy-headers.ts` | hop-by-hop headers, `forwardRequestHeaders`, `daemonReplyHeaders` (was `replyHeaders`), `rawResponseHead` |
| `proxy-error-reply.ts` | `ProxyErrorReply` (was `ProxyRefusal`), `deniedReply(deny)` (was `refusal`), `unreachableReply`, `oversizedBodyReply`, `sendErrorReply`, `writeRawErrorReply` |

- `decideRequest` returns `ForwardedDockerRequest | ProxyErrorReply` (was
  `ProxyOutcome`/`InFlightRequest`).
- `relayHttpRequest` reads as: match the route → reply `deniedReply` on deny → read the body by
  kind (`readRequestBody`) → reply `oversizedBodyReply` when too large → `decideRequest` →
  forward or reply. Each step is a named function under 40 lines.
- No file over about 250 lines; every file has a purpose header and the guideline order.
- Messages and statuses are unchanged; the moved tests pass without edits to assertions.

## Steps

- [ ] **Step 1:** `git mv` the source into the folder as `docker-daemon-proxy.ts`, fix imports,
  `pnpm run typecheck` exits 0.
- [ ] **Step 2:** Extract the files tabled, renaming as listed. After each extraction
  `pnpm run typecheck` and `pnpm test` exit 0.
- [ ] **Step 3:** Move the test file and update the `test` script.
- [ ] **Step 4: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0; `wc -l src/runtime-security/docker-access/docker-daemon-proxy/*.ts`
  shows no file over about 250 lines.
- [ ] **Step 5: Commit.**
  ```bash
  git commit -m "refactor: split the Docker daemon proxy by concern" \
    -m "One 594-line file held the server, the request decision, HTTP and upgrade relay, header copying and error replies, and named a deny a refusal."
  ```
