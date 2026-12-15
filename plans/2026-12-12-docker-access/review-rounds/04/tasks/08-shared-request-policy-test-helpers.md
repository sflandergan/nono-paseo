# 08 — Shared request-policy test helpers

**Objective:** Each request-policy pipeline test helper exists once, in
`request-policy-test-support.ts`, and every route-policy test imports it.

**Branch:** `feature/14-docker-access`.

**Findings:** F12 (low). Threads 4937549810, 4937554613 (and the helper part of 4937541583).

**Dependencies:** task 07. Test-only; no source change.

**Files (modify):**
- `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts`
- `test/runtime-security/docker-access/request-policy/network-route-policies.test.ts`
- `test/runtime-security/docker-access/request-policy/volume-route-policies.test.ts`
- `test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts`
- `test/runtime-security/docker-access/request-policy/daemon-route-policies.test.ts`
- `test/runtime-security/docker-access/request-policy/exec-route-policies.test.ts`
- `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`
- `test/runtime-security/docker-access/request-policy/docker-request-policy.test.ts` (only
  `RequestOptions`)

## The problem

`docs/CODING_GUIDELINES.md`: "Put a helper used by two modules in its own module … never copy
it." These are copied (line numbers before task 04's renames; find them by name):

| Helper | Copies |
|---|---|
| `RequestOptions` | network:32, volume:27, container-operation:27, exec:24, image:20, daemon:25, docker-request-policy:39 |
| `parse` | network:39, volume:34, container-operation:34, daemon:32 (adds `daemonApiVersion`) |
| `decide` | network:51, volume:46, container-operation:46, exec:31, image:27, daemon:44 (adds `daemonApiVersion`) |
| `routePolicy(name)` | network:65, volume:60, container-operation:60, daemon:58 |
| `responseContext` | network:71, volume:66, container-operation:66 (daemon:64 differs: takes a version) |
| `body(name, daemonBody, request)` | network:83, volume:78, container-operation:78 |
| `changes(name, daemonBody, request)` | network:89, volume:84, container-operation:84 |
| `forwardedQuery` | network:99, volume:94, container-operation:94, exec:45, image:41 |

## Design

In `request-policy-test-support.ts` export:

- `interface RequestOptions { method?; path; query?; bodyText?; daemonApiVersion? }`.
- `requestPolicyFor(policies: readonly DockerRoutePolicy[])` returning
  `{ read(request): DockerRequest; decide(request, resolved?): DockerPolicyDecision;
  routePolicy(name): DockerRoutePolicy; replyBody(name, daemonBody, request, version?): unknown;
  replyChanges(name, daemonBody, request): readonly AgentDockerObjectChange[] }`. `read` fails the
  test (`assert.fail`) on a denial, as `parse` does today; `decide` returns the denial.
  `daemonApiVersion` defaults to `testApiVersion("1.56")`. `replyBody` covers the daemon variant
  through its optional version.
- `forwardedQuery(query: string): string`.

Each test file creates `const policy = requestPolicyFor(<its policies>)` and destructures what it
uses. Keep names short in the call sites (`const { read, decide } = requestPolicyFor(…)`).
Assertions do not change.

## Steps

- [ ] **Step 1: Add** the exports and migrate one file (`network-route-policies.test.ts`); run
  `pnpm test` — green.
- [ ] **Step 2: Migrate** the remaining files; delete the local copies.
- [ ] **Step 3: Verify.** `grep -n "^function \(parse\|decide\|routePolicy\|responseContext\|body\|changes\|forwardedQuery\)\b\|^interface RequestOptions" test/runtime-security/docker-access/request-policy/*.test.ts`
  prints nothing. The test count reported by `pnpm test` is unchanged. `pnpm run typecheck`,
  `pnpm run format`, `pnpm run format:check` exit 0.
- [ ] **Step 4: Commit.**
  ```bash
  git add test/runtime-security/docker-access/request-policy
  git commit -m "test: share the request-policy pipeline helpers" \
    -m "Seven route-policy test files carried their own copy of the same pipeline helpers; one shared copy keeps them from drifting."
  ```
