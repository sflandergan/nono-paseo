# 06 — Proxy naming and comments

**Objective:** Names in Docker access say what a value is, not how it is cached or which step
produced it; the newer-version refusal explains why it rarely triggers; the reusable field
policies module has a plain name.

**Branch:** `feature/14-docker-access`.

**Findings:** F6, F7, F8, F9 (low). Threads 4936402916, 4936429648, 4936438068, 4936470815,
4935586359, 4935598816, 4936490876, 4935699435, 4936159271.

**Dependencies:** task 05. Behaviour-preserving.

**Files (modify):**
- `src/runtime-security/docker-access/docker-access.ts`
- `src/runtime-security/docker-access/agent-docker-objects-removal.ts`
- `src/runtime-security/docker-access/agent-proxy-registry.ts`
- `src/runtime-security/docker-access/archived-agent-clean-up.ts`
- `src/runtime-security/docker-access/docker-daemon-client.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts`
- `src/runtime-security/docker-access/request-policy/docker-request-policy.ts`
- `src/runtime-security/docker-access/request-policy/docker-field-policy-combinators.ts` →
  `docker-field-policy-expressions.ts` (`git mv`)
- `test/runtime-security/docker-access/request-policy/docker-field-policy-combinators.test.ts` →
  `docker-field-policy-expressions.test.ts` (`git mv`)
- every importer found by grep, plus the tests that construct the renamed dependency

## Changes

1. **"Once" (F6).** The dependency `agentDockerObjectsFilesOnce: () => Promise<AgentDockerObjectsFiles>`
   (`agent-docker-objects-removal.ts:30`, `agent-proxy-registry.ts:43`,
   `archived-agent-clean-up.ts:28`, wiring at `docker-access.ts:64-78`) becomes
   `loadAgentDockerObjectsFiles`. Its JSDoc says what callers get: "Returns the shared files that
   keep agents' Docker objects." The memoising detail ("resolves the Paseo home on first call; a
   rejection is not cached") moves to `memoizeAgentDockerObjectsFiles` in `docker-access.ts`,
   whose cache variable `filesOnce` becomes `pendingFiles`.
2. **Relay names (F7).** In `http-request-relay.ts`: `recordReplyChanges` (`:193`) becomes
   `applyReplyObjectChanges`; inline `warnReplyNotRecorded` (`:209-218`) at its two callers,
   keeping the exact warning text. In `docker-daemon-client.ts`, `collectBody` (`:89`) becomes
   `readBody` (operator's suggestion), with callers in `docker-daemon-client.ts`,
   `http-request-relay.ts` (including the local `collectReplyBody` → `readReplyBody`), and
   `upgrade-request-relay.ts`.
3. **Version comment (F8).** Above the newer-version check in `matchRouteIn`
   (`docker-request-policy.ts:95-103`) add: "Docker clients negotiate their API version from
   `/_ping` and `/version`, which the proxy caps at the reviewed version (see
   `daemon-route-policies.ts`), so only a client that forces a newer version — for example with
   `DOCKER_API_VERSION` — reaches this refusal."
4. **Field policy expressions (F9).** `git mv` the module and its test to
   `docker-field-policy-expressions(.test).ts`; update imports; header comment: "Reusable Docker
   field policy expressions: accept anything, require an empty value, a string, one of a list, or
   apply field policies to nested objects and lists." Rename nothing inside.

## Steps

- [ ] **Step 1: Apply** changes 1–4.
- [ ] **Step 2: Verify.** `grep -rn "FilesOnce\|filesOnce\|collectBody\|recordReplyChanges\|warnReplyNotRecorded\|combinator" src test docs`
  prints nothing. `pnpm run typecheck`, `pnpm test`, `pnpm run format`, `pnpm run format:check`
  all exit 0.
- [ ] **Step 3: Commit.**
  ```bash
  git add -A src test docs
  git commit -m "refactor: name Docker access dependencies and helpers by what they return" \
    -m "Once suffixes, record, and combinator leaked implementation detail into names; the version refusal now explains why negotiating clients never reach it."
  ```
