# 15 — Full gate and audit record

**Objective:** The whole verification gate passes on the round's final commit, and its results
and the changed-code audit are recorded in this file.

**Branch:** `feature/14-docker-access`.

**Findings:** evidence gap from the round 03 review (round 02's gate results were not recorded),
F17 (audit record).

**Dependencies:** tasks 01–14.

**Files (modify):** this file only, plus any fix a failing command requires (one commit per fix).

## Steps

- [ ] **Step 1: Gate**, in order, from a clean tree:
  `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
  `pnpm test:integration`. Each must exit 0. A command that cannot run (Docker, kernel
  enforcement, artifact) is recorded as unavailable with the exact command and exit code; it is
  not a pass.
- [ ] **Step 2: Record** below the head commit and each command's exit code.
- [ ] **Step 3: Dependency check.** No import cycle, no route-policy module importing another,
  and nothing under `src` except the Docker daemon proxy imports
  `request-policy/docker-request-policy.ts`; record the command used and its result.
- [ ] **Step 4: Changed-code audit.** Paste the list from task 12 Step 4, and add each new module
  and exported type from this round with the glossary term or effect it is named after.
- [ ] **Step 5: Commit** this file:
  `git commit -m "docs: record review round 03 gate results and audit"`.

## Gate results

| Command | Exit code | Notes |
|---|---|---|
| `pnpm run typecheck` | 0 | Passed. |
| `pnpm test` | 0 | Passed: 662 tests, 662 pass, 0 fail. |
| `pnpm run format:check` | 0 | Passed. |
| `pnpm build` | 0 | Passed. |
| `pnpm test:integration` | 0 | Passed: 12 tests, 12 pass, 0 fail. The disposable daemon reached plugin status `running` after reload and in the listing, and `a sandboxed agent uses Docker without host access` passed. The first run at `46cbfad` failed (7 pass, 2 fail) because the scenario created a volume under task 03's reserved `nono-paseo-` prefix; commit `ceb25be` changed that fixture to `test-data-...`, and the whole gate was rerun and passed at `ceb25be`. |

Final head commit: `849e99bff2930e1f1caffd721edeaf05c8ede145` (`Align Docker access docs with verification gate`, a docs-only reconciliation after `ceb25be`). The controller reran all five gate commands on this final commit: typecheck 0, test 662 pass / 0 fail, format:check 0, build 0, test:integration 12 pass / 0 fail. `ceb25be` was the first fully passing gate after the fixture correction; `46cbfad` recorded the blocked state.

## Dependency check

Commands first recorded on `46cbfad574fa6d93235efb6616f9c2570c2d0573` and re-run by the controller on the final head `ceb25beba3451c6e88f3a1e89a5e09db975946f0` (the correction changed an integration fixture only). Results unchanged:

- **No import cycle:** `grep -rn "^import" src/runtime-security/docker-access/request-policy` (189 import lines read; dependencies point one way — value objects → shared helpers → feature modules → entrypoint; no module imports a module that imports it back). Reverse-import check `grep -rnE "from ['\"].*(docker-daemon-proxy|agent-proxy-registry|archived-agent-clean-up|agent-docker-objects-removal|docker-access\.ts|paseo-home|supported-provider)" src/runtime-security/docker-access/request-policy src/runtime-security/agent-id.ts src/runtime-security/docker-access/agent-docker-objects.ts src/runtime-security/docker-access/agent-docker-objects-file.ts src/runtime-security/docker-access/strict-json.ts src/runtime-security/docker-access/volume-name.ts src/runtime-security/docker-access/unix-socket-path.ts src/runtime-security/docker-access/docker-object-id.ts src/runtime-security/docker-access/docker-object-reference.ts src/runtime-security/docker-access/docker-api-version.ts` exited 1 with no matches.
- **No route-policy module importing another:** `grep -rnE "from ['\"][^'\"]*(docker-route-policies|container-operation-route-policies|daemon-route-policies|exec-route-policies|image-route-policies|network-route-policies|volume-route-policies|container-create-policy)" src/runtime-security/docker-access/request-policy/route-policies --include='*.ts'` exited 1 with no output. The only cross-imports inside `route-policies/` are the `container-create` field-policy helper modules importing sibling field-policy helpers; the route-policy modules themselves import only shared request-policy/value-object modules.
- **Only the Docker daemon proxy imports `request-policy/docker-request-policy.ts`:** `grep -rn "docker-request-policy" src --include='*.ts'` exited 0 with four matches, all under `src/runtime-security/docker-access/docker-daemon-proxy/`: `docker-request-decision.ts:7`, `proxy-body.ts:2`, `http-request-relay.ts:5`, `upgrade-request-relay.ts:8`.

## Changed-code audit

Task 12 Step 1 list (every `src/` file changed by this PR plus the two modules this task added), with the correction or justification per item. Final line counts are from `wc -l` after `pnpm run format`.

| File | Header | Order | Lines | >40-line body | Correction / justification |
|---|---|---:|---:|---|---|
| `src/index.server.ts` | added | corrected | 43 | none | Purpose header added; the private logger moved inside the exported contribution so the entry point precedes its private helper. |
| `src/runtime-security/agent-id.ts` | added | follows | 28 | none | Purpose header added. |
| `src/runtime-security/docker-access/agent-docker-objects-file.ts` | added | corrected | 217 | none | Purpose header added; the mode constants moved below the exported interface. |
| `src/runtime-security/docker-access/agent-docker-objects-removal.ts` | present | follows | 99 | none | Unchanged. |
| `src/runtime-security/docker-access/agent-docker-objects.ts` | added | corrected | 174 | none | Purpose header added; the private `MutableObjects` interface moved below the exported factory. |
| `src/runtime-security/docker-access/agent-path-key.ts` | added | follows | 26 | none | Purpose header added. |
| `src/runtime-security/docker-access/agent-proxy-registry.ts` | present | follows | 117 | none | Unchanged. |
| `src/runtime-security/docker-access/archived-agent-clean-up.ts` | present | follows | 84 | none | Unchanged. |
| `src/runtime-security/docker-access/docker-access-logger.ts` | present | follows | 9 | none | Single comment is the first comment after imports and states the file purpose. |
| `src/runtime-security/docker-access/docker-access.ts` | present | follows | 114 | none | Unchanged. |
| `src/runtime-security/docker-access/docker-api-version.ts` | added | corrected | 55 | none | Purpose header added; constants and the reviewed-version check moved before the exported functions. |
| `src/runtime-security/docker-access/docker-daemon-client.ts` | added | corrected | 141 | none | Purpose header added; constants moved after exported types; exported `collectBody` and `parseJsonOrNull` moved before private `requestJson`. |
| `src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts` | present | follows | 95 | none | Unchanged. |
| `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts` | present | follows | 121 | none | Unchanged. |
| `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts` | present | corrected | 229 | none | Shared `BUFFERED_RESPONSE_LIMIT_BYTES` and `readStrictJsonBodyBytes` moved to the leaf `proxy-body.ts`; exports no longer sit after private helpers. |
| `src/runtime-security/docker-access/docker-daemon-proxy/proxy-body.ts` | added | follows | 25 | none | New shared leaf module for the reply-buffer limit and strict-JSON request body reader; effect: body byte limits and request body reading shared by both relays. |
| `src/runtime-security/docker-access/docker-daemon-proxy/proxy-error-reply.ts` | present | follows | 69 | none | Unchanged. |
| `src/runtime-security/docker-access/docker-daemon-proxy/proxy-headers.ts` | present | follows | 76 | none | Unchanged. |
| `src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts` | present | follows | 193 | none | Task 08 finding corrected: shared body helpers now come from leaf `proxy-body.ts`, not sibling `http-request-relay.ts`. |
| `src/runtime-security/docker-access/docker-daemon-socket.ts` | present | follows | 39 | none | Unchanged. |
| `src/runtime-security/docker-access/docker-endpoint.ts` | added | corrected | 85 | none | Purpose header added; the default socket constant moved below the exported endpoint type. |
| `src/runtime-security/docker-access/docker-object-id.ts` | added | follows | 52 | none | Purpose header added. |
| `src/runtime-security/docker-access/docker-object-reference.ts` | added | follows | 79 | none | Purpose header added. |
| `src/runtime-security/docker-access/docker-object-resolution.ts` | present | follows | 135 | none (decomposed) | `resolveDockerObjectReferences` (44-line function, 41-line body) split into per-kind resolvers; exported function is 26 lines. |
| `src/runtime-security/docker-access/request-policy/agent-docker-object-checks.ts` | present | follows | 81 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-api-path.ts` | present | follows | 41 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-field-policy-combinators.ts` | present | follows | 130 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-field-policy.ts` | present | follows | 27 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-forward-path.ts` | added | follows | 57 | none | New function module split out of `docker-request-policy.ts`; effect: builds the forwarded Docker API path and substitutes resolved target IDs. |
| `src/runtime-security/docker-access/request-policy/docker-namespace-modes.ts` | present | follows | 16 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-network-modes.ts` | present | follows | 41 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-object-field-policies.ts` | present | follows | 87 | none (decomposed) | `agentContainerReference` (44-line function) now delegates review and forward to private named helpers; exported function is 13 lines. |
| `src/runtime-security/docker-access/request-policy/docker-object-references.ts` | present | follows | 40 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts` | present | follows | 52 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-request-policy.ts` | present | corrected | 225 | none (decomposed) | 327-line file split below 250: overlap assertion moved to `docker-route-policy.ts`, forward-path building to `docker-forward-path.ts`, path references to `docker-route-path.ts` as `dockerObjectReferencesInPath`, and the field-review step to `request-fields.ts`; `judgeRequestIn`'s review step removed so its span is under 40 lines. |
| `src/runtime-security/docker-access/request-policy/docker-route-path.ts` | present | follows | 245 | none | Exported `dockerObjectReferencesInPath` added (moved from `docker-request-policy.ts`); still under 250 lines. |
| `src/runtime-security/docker-access/request-policy/docker-route-policies.ts` | present | follows | 22 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-route-policy.ts` | present | follows | 144 | none | Exported `assertNoOverlappingRoutePolicies` moved here from `docker-request-policy.ts`; route-path import already existed, so no import cycle. |
| `src/runtime-security/docker-access/request-policy/network-endpoint-fields.ts` | present | follows | 36 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/owner-label.ts` | present | corrected | 42 | none | Private `RESERVED_LABEL_PREFIX` moved below the exported function so exported and private constants do not interleave. |
| `src/runtime-security/docker-access/request-policy/request-fields.ts` | present | follows | 170 | none | Exported `reviewRequestFields` added (moved from `docker-request-policy.ts`); applies a route policy's query and body field policies. |
| `src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts` | present | follows | 32 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/resource-limit-fields.ts` | present | follows | 39 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/anonymous-volumes.ts` | present | follows | 85 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/container-config-fields.ts` | present | follows | 41 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/container-create-policy.ts` | present | follows | 48 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/host-config-fields.ts` | present | follows | 65 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/mount-fields.ts` | present | follows | 125 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/network-mode-fields.ts` | present | follows | 198 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/tmpfs-fields.ts` | present | follows | 97 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts` | present | follows | 180 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/daemon-route-policies.ts` | present | follows | 117 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/exec-route-policies.ts` | present | follows | 91 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts` | present | follows | 165 | none | Unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/network-route-policies.ts` | present | follows | 245 | none | Unchanged; under 250 lines. |
| `src/runtime-security/docker-access/request-policy/route-policies/volume-route-policies.ts` | present | follows | 137 | none | Unchanged. |
| `src/runtime-security/docker-access/strict-json.ts` | present | corrected | 157 | none | Private helper types (`ObjectFrame`, `ArrayFrame`, `Frame`, `StringOutcome`) moved below the private helper functions. |
| `src/runtime-security/docker-access/unix-socket-path.ts` | added | follows | 39 | none | Purpose header added. |
| `src/runtime-security/docker-access/volume-name.ts` | added | follows | 34 | none | Purpose header added. |
| `src/runtime-security/error-description.ts` | present | follows | 7 | none | Single comment is the first comment after imports and states the file purpose. |
| `src/runtime-security/paseo-home.ts` | present | follows | 52 | none | Unchanged. |
| `src/runtime-security/profile-application/apply-profile.ts` | added | follows | 117 | none | Purpose header added. |
| `src/runtime-security/profile-application/directory-path.ts` | added | follows | 100 | none | Purpose header added. |
| `src/runtime-security/profile-application/git-directory.ts` | added | corrected | 220 | none | Purpose header added; private `GitFileName` and `GitFolderName` types moved below the exported function. |
| `src/runtime-security/profile-application/nono.ts` | added | corrected | 360 | none | Purpose header added; exported types before constants and private types/state after the exported function. Size justified: one nono prerequisite-to-launch pipeline shares a single 30 s hook deadline and the module-level `packPull` promise across concurrent openings; its helpers are each under 40 lines and nono-specific, so splitting would export shared coordination state across modules without a distinct domain boundary. |
| `src/runtime-security/profile-application/opencode-runtime-directory.ts` | added | follows | 50 | none | Purpose header added. |
| `src/runtime-security/supported-provider.ts` | present | follows | 16 | none | Unchanged. |

No function-like body exceeds 40 lines after these corrections; the largest remaining function span is 36 lines (`createDockerAccess`).

New modules in this task and their naming: `docker-daemon-proxy/proxy-body.ts` (infrastructure named after its concrete role: body byte limits and strict-JSON request body reading shared by the relays) and `request-policy/docker-forward-path.ts` (named after its concrete effect: builds the forwarded Docker API path). No new exported type: `dockerObjectReferencesInPath`, `assertNoOverlappingRoutePolicies`, `reviewRequestFields`, `forwardPath`, `BUFFERED_RESPONSE_LIMIT_BYTES`, and `readStrictJsonBodyBytes` are moved or exposed existing helpers with no new domain type; existing value objects (`AgentId`, `DockerApiVersion`, `DockerObjectId` types, `VolumeName`, `UnixSocketPath`, `DirectoryPath`, `TargetDockerObject`) retain their glossary terms.

### New modules and exported types from tasks 02–14

New modules (from `git diff --diff-filter=A 32d226c..HEAD --name-status -- src`, plus the task 09 rename of `docker-path.ts`):

- `docker-access/agent-docker-objects-removal.ts` — exports `AgentDockerObjectsRemoval` and `AgentDockerObjectsRemovalDependencies`; named after the glossary term **Agent Docker object** and the concrete effect of removing an archived agent's Docker objects.
- `docker-access/agent-proxy-registry.ts` — exports `AgentProxyRegistry` and `AgentProxyRegistryDependencies`; named after the glossary term **Docker daemon proxy** (the per-agent registry of proxies).
- `docker-access/archived-agent-clean-up.ts` — exports `ArchivedAgentCleanUp` and `ArchivedAgentCleanUpDependencies`; named after its concrete effect: the plugin-start clean-up of archived and missing agents' Docker objects.
- `docker-access/docker-daemon-socket.ts` — exports `DockerDaemonSocket`; named after its concrete effect: the host Docker daemon socket's availability.
- `docker-access/docker-daemon-proxy/docker-daemon-proxy.ts` — exports `DockerDaemonProxyOptions` and `DockerDaemonProxy` (moved from the former single proxy module); named after the glossary term **Docker daemon proxy**.
- `docker-access/docker-daemon-proxy/docker-request-decision.ts` — exports `DockerProxyContext` and `ForwardedDockerRequest`; named after its concrete effect: decides one matched Docker request through the **Docker request policy** and **Docker policy decision**.
- `docker-access/docker-daemon-proxy/http-request-relay.ts` — no new type; named after its concrete effect: relays one plain HTTP Docker request.
- `docker-access/docker-daemon-proxy/upgrade-request-relay.ts` — no new type; named after its concrete effect: relays one Docker upgrade request.
- `docker-access/docker-daemon-proxy/proxy-body.ts` — no new type; named after its concrete effect: body byte limits and strict-JSON request body reading shared by the relays.
- `docker-access/docker-daemon-proxy/proxy-error-reply.ts` — exports `ProxyErrorReply`; named after its concrete effect: the proxy's own error replies and their writers.
- `docker-access/docker-daemon-proxy/proxy-headers.ts` — no new type; named after its concrete effect: HTTP header translation between the client, the daemon, and the reply.
- `request-policy/docker-api-path.ts` — exports `DockerApiPath` (moved from `docker-path.ts`, refusal field renamed to `reason`); named after its concrete effect: a parsed Docker API path's version and decoded segments, or why it is refused.
- `request-policy/docker-field-policy-combinators.ts` — no new type; named after the glossary term **Docker field policy** (its reusable combinators).
- `request-policy/docker-forward-path.ts` — no new type; named after its concrete effect: builds the forwarded Docker API path and substitutes resolved target IDs.
- `request-policy/request-fields.ts` — no new type; named after the glossary term **Request field** (collects, reviews, and forwards a route's request fields).
- `request-policy/docker-route-path.ts` — renamed from `docker-path.ts`; exports `TargetDockerObject` (glossary term **Target Docker object**, renamed from `DockerObjectInPath`) and `DockerRoutePathMatch` (renamed from `DockerPathMatch`); matches a **Docker route policy** path and names the **Target Docker object**.
- `request-policy/route-policies/container-create/tmpfs-fields.ts` — no new type; named after its concrete effect: the reviewed tmpfs option field policies for container create.
- `runtime-security/paseo-home.ts` — no new type; named after its concrete effect: resolves the canonical Paseo home directory from the trusted plugin environment (returns the `DirectoryPath` value object).
- `runtime-security/supported-provider.ts` — no new type; named after the glossary term **Supported provider**.

Other new exported types introduced by tasks 02–14:

- `DockerRouteMatch` in `request-policy/docker-route-policy.ts` — named after the glossary term **Docker route policy** (the match of a route policy; renamed from `MatchedRoute`, D3).
- `DockerApiVersionLookup` in `docker-access/docker-daemon-client.ts` — named after its concrete effect: the daemon's newest Docker API version from `GET /_ping`, or why it could not be read.

Recorded observations:

- (a) Task 06: the task 04 failed-load cache-eviction branch is now defensive-only under D1+F7 (unreadable files load as empty; reads never write) — no correctness defect.
- (b) Task 14: the documentation grep for "covered" (`grep -rn "covered" docs --include='*.md'`) intentionally still matches `docs/contexts/runtime-security/CONTEXT.md:36` (`_Avoid_: Covered provider, covered opening`), which task 11 mandated verbatim, plus `docs/adr/0001-automatic-official-pack-bootstrap.md:8,19` and `docs/adr/0002-read-only-git-access-for-linked-worktrees.md:20` (ADR 0001/0002, exempt) — expected exception, not a failure.
