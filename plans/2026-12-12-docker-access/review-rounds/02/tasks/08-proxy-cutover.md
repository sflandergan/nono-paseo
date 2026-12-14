# 08 — Proxy cutover

**Objective:** The Docker daemon proxy uses `matchDockerRoute`, `readDockerRequest` and `judgeDockerRequest`, applies each route's daemon-response handling, and the old policy files and their tests no longer exist.

**Branch:** `feature/14-docker-access`.

**Findings:** F2, F3, F9, F10.

**Dependencies:** tasks 03–07. **Required context:** `plan.md` "Design".

**Files (modify):**
- `src/runtime-security/docker-access/docker-daemon-proxy.ts`
- `src/runtime-security/docker-access/docker-object-resolution.ts` (I/O only; types move)
- `src/runtime-security/docker-access/request-policy/docker-route-policies.ts` (final registry check)
- `test/runtime-security/docker-access/fake-docker-daemon.ts`, `docker-daemon-proxy.test.ts`

**Files (new tests):** `test/runtime-security/docker-access/request-policy/docker-route-policies.test.ts`,
`request-policy/docker-cli-requests.test.ts` (moved from `test/.../docker-cli-requests.test.ts`).

**Files (delete with `git rm`):**
- `src/runtime-security/docker-access/{allowed-fields,docker-policy-decision,docker-request-policy,docker-routes,docker-response-handling,owner-label}.ts`
- `src/runtime-security/docker-access/policy/` (all six files)
- `test/runtime-security/docker-access/{policy-containers,policy-daemon-info,policy-exec-instances,policy-images,policy-networks,policy-volumes}.test.ts`, `policy-test-support.ts`, `docker-request-policy.test.ts`, `docker-cli-requests.test.ts` (after the port)

Before deleting, run
`grep -rnE "allowed-fields|docker-policy-decision|docker-request-policy|docker-routes|docker-response-handling|owner-label|/policy/" src test --include=*.ts`
and migrate every importer outside the files being deleted (the earlier survey found only
`docker-daemon-proxy.ts`).

## Proxy changes

- **Entry:** `handleRequest` and `handleUpgrade` call `matchDockerRoute(method, url.pathname)`
  first; a denial is answered as today (`refusal`). The body is read according to
  `matched.policy.requestBody.kind` (`json` → read ≤ 1 MiB, `stream` → piped later, `none` →
  resumed). `bodyHandlingOf` is deleted. `MAX_STRICT_JSON_BODY_BYTES` is imported from the new
  entrypoint.
- **Decision:** `decideIncoming` calls `readDockerRequest(matched, { query, bodyText,
  daemonApiVersion })`, resolves `parsed.references` through `resolveDockerObjectReferences`, then
  `judgeDockerRequest(parsed, objects.snapshot(), resolved)`. On Allow, a `BodyNeedingVolumeNames`
  body is completed by reserving `volumeCount` names with `objects.reserveAnonymousVolumeName()` and
  calling `withNames`; the reserved names travel with the in-flight request as
  `reservedVolumeNames`. `completeAnonymousVolumes` and `withCompletedBody` are deleted.
- **Forward:** path, query and body come from `allow.request`. The daemon request is built as today.
- **Response:** a route is buffered when its `daemonResponse` has `body` or `changes`; otherwise the
  reply is piped with headers flushed immediately (keep the existing comment on why). Headers pass
  through `daemonResponse.headers` when present. After a 2xx reply, every returned
  `AgentDockerObjectChange` is applied to the aggregate (`created` → `add`, `removed` → `remove`) in
  order; `body` shapes the reply for any status. `ForwardedDockerRequest`, `RESPONSE_HANDLING`,
  `isBufferedRoute`, `afterForwardedResponse`, `responseBody`, `responseHeaders` and
  `advertisedApiVersion` are deleted; `HOP_BY_HOP_HEADERS` moves into the proxy file.
- **Resolution (`docker-object-resolution.ts`):** keep only the I/O. It accepts
  `DockerObjectReferences` and returns `DockerObjectResolution` with the new
  `ResolvedDockerObjects` (from `request-policy/resolved-docker-objects.ts`): containers and
  networks as today; `execInstance` from `GET /exec/{id}/json` (`ID` and `ContainerID` parsed with
  `parseExecId`/`parseContainerId`; non-200 or unparsable → `null`); `volumeExists` from
  `GET /volumes/{name}` (200 → exists, any other status → does not).
- **Fake daemon:** add `GET /volumes/{name}` (200 for volumes it created or was seeded with, 404
  otherwise) and `POST /volumes/create` (201 with `{ Name, Labels }`) to `fake-docker-daemon.ts`.

## Steps

- [x] **Step 1: Failing tests first.**
  - `docker-route-policies.test.ts`: constructing `createDockerRequestPolicy(dockerRoutePolicies)`
    does not throw; route names are unique; every route name appears at least twice as a `[name]`
    prefix in test titles across `test/runtime-security/docker-access/request-policy/*.test.ts` (read
    the files with `node:fs`; the check exists so no route ships without tests).
  - `docker-daemon-proxy.test.ts`: add `[volume-create] a volume the daemon already has is refused
    and never created` (403 with the reason, the fake daemon received no `POST /volumes/create`),
    and `[volume-create] a new volume is created and then usable by the agent`. Keep every
    existing assertion of the proxy tests and of `docker-access.test.ts`; if an assertion must change
    because a reason string changed, change only that string and list it in the task report.
  - Move `docker-cli-requests.test.ts` to `request-policy/` on the new support and assert the
    forwarded body of every case, not only the "rich" one.
  - F10: compare `docker-request-policy.test.ts` ("a request without a version is forwarded at an
    older daemon's version") with `docker-daemon-proxy.test.ts` ("a request without a version is
    forwarded at the daemon's version when that is older"). The pipeline test now covers the version
    rule. Keep the proxy test only if it is the one test proving the proxy takes the version from the
    daemon's `/_ping` `Api-Version` header, and say so in its title; otherwise delete it.
  Run `pnpm test` — the new tests fail before the cutover.

- [x] **Step 2: Implement** the proxy and resolution changes.

- [x] **Step 3: Delete the old policy** with `git rm` (files above); run the grep from the header
  again — it must print nothing outside the new `request-policy/` directory.

- [x] **Step 4: Verify.**
  - `pnpm run typecheck`, `pnpm test`, `pnpm build` exit 0.
  - `grep -rnE "RouteKind|RouteRule|ReferenceSet|AllowedField|decideDaemonInfo|unreviewedParameter|DockerRequestReading|AgentDockerObjectsView|containerOfExec|ForwardedDockerRequest" src test` prints nothing.
  - `pnpm test:integration` (needs Docker; it runs `dist/`, so build first). Report the exact command
    and exit code; an unavailable Docker is reported as unavailable, never as a pass.

- [x] **Step 5: Format and audit.** `pnpm exec prettier --write` on created/changed files (the old
  ones are gone); report every changed exported declaration and any function over 40 lines in
  `docker-daemon-proxy.ts` and `docker-object-resolution.ts` with file and line and the correction
  or a concrete exception (the existing upgrade-body reader is a candidate to report, not to
  restructure here).

- [x] **Step 6: Commit.**
  ```bash
  git add -A src test
  git commit -m "refactor: route the Docker daemon proxy through the new Docker request policy"
  ```
