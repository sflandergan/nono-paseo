# 11 — Daemon-independent denials first

**Objective:** A request the policy can refuse without asking the daemon — a malformed or
oversized body, an unknown query parameter or field — gets its 400 or 403 even when the daemon is
down, instead of a 502 "Docker daemon unreachable".

**Branch:** `feature/14-docker-access`.

**Findings:** F18 (low; operator added it to this round).

**Dependencies:** task 10 (names after tasks 04–07; tests land in the split proxy files from
task 09).

**Files (modify):**
- `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts`
- `src/runtime-security/docker-access/request-policy/docker-request-policy.ts`
- `src/runtime-security/docker-access/request-policy/docker-route-policy.ts`
- request-policy tests that call `readDockerRequest`/`judgeDockerRequest` (shared helpers from
  task 08 in `request-policy-test-support.ts`)
- `test/runtime-security/docker-access/docker-daemon-proxy/daemon-version-and-reachability.test.ts`
  (created in task 09)

## The defect

`decideRequest` (`docker-request-decision.ts:46-74` at `03f2248`) first looks up the daemon's API
version (`:52-55`, a `GET /_ping`), answering 502 when that fails, and only then reads the request
(`:57-58`). Reading the request needs the daemon version for one thing only: the forward version
of an unversioned request, `olderDockerApiVersion(REVIEWED_DOCKER_API_VERSION, daemonApiVersion)`
(`docker-request-policy.ts:145-147`). Every denial `readDockerRequest` makes — unknown query
parameter (`:131-132`), body over 1 MiB, malformed JSON, non-object body (`:180-197`), unknown or
miscased body field — is independent of that version. With the daemon down, all of them are
answered 502 "Docker daemon unreachable".

## Design

- `readDockerRequest(matched, { query, bodyText })` no longer takes `daemonApiVersion`. The
  `DockerRequest` (task 04's name) no longer carries `forwardVersion`.
- `judgeDockerRequest(request, agent, dockerObjects, daemonApiVersion)` takes the daemon version
  and derives the forward version itself (`matched.version ?? olderDockerApiVersion(…)`), so
  `forwardPath` still receives it. Keep the derivation in one place in
  `docker-request-policy.ts`.
- `decideRequest` order: read the request (deny → reply) → look up the daemon version (fail →
  502) → resolve references (fail → 502) → judge.
- If `DaemonResponseContext` or a route policy reads `request.forwardVersion`, pass the forward
  version through `ForwardedDockerRequest` instead (`grep -rn forwardVersion src` after the
  change must show one producer).

## Steps

- [ ] **Step 1: Failing test** in `daemon-version-and-reachability.test.ts`: "a malformed request
  body is rejected with malformed status even when the Docker daemon is unreachable". Start the
  proxy against a missing daemon socket (as the existing unreachable-daemon test does), send
  `POST /v1.56/containers/create` with body `{"Image":`, and assert status 400 and message
  `nono-paseo: malformed JSON request body`. Add the same for an unknown query parameter → 403.
  Run `pnpm test`; both fail (502 today).

- [ ] **Step 2: Implement** the design; update the shared test helpers' `read`/`decide` to the
  new signatures (the `daemonApiVersion` option moves to `decide`).

- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` all exit 0. The existing unversioned-forwarding tests still pass.

- [ ] **Step 4: Commit.**
  ```bash
  git add src/runtime-security/docker-access test/runtime-security/docker-access
  git commit -m "fix: refuse invalid requests before contacting the Docker daemon" \
    -m "With the daemon down, a malformed body or unknown parameter was answered as 'Docker daemon unreachable', hiding the client's own mistake; only the forward version of an unversioned request needs the daemon."
  ```
