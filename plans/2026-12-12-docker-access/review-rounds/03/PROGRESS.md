# Review round 03 — progress ledger

Branch: `feature/14-docker-access`. Plan: `review-rounds/03/plan.md`.

Track each task's status and commit hash here as workers complete. Trust this ledger plus
`git log` after any compaction or resume; never re-dispatch a task marked DONE.

| # | Task | Status | Commit(s) | Notes |
|---|------|--------|-----------|-------|
| 01 | Merge origin/main | DONE | 32d226c | Accepted: merge parents fc97e11/86783fa, four docs files, all audit items retained |
| 02 | Upgrade routes and upgraded sockets | DONE | eb6744f | Accepted: typecheck/test(644)/format:check re-run; 403 guard, socket lifecycle, JSON content-type verified in diff |
| 03 | Reserved anonymous volume names | DONE | b6a059b | Accepted: typecheck/test(647)/format:check re-run; prefix denial before existence check, immediate queued save via never-rejecting saveQueue |
| 04 | Unrecorded object changes and failure reasons | DONE | 4fb6154, e9752a6 | Accepted: typecheck/test(652)/format:check re-run; changes(null) on unreadable 2xx + exact warning, cache eviction, reason in 502/log |
| 05 | Container create mounts | DONE | d6577f4, 2b3065a, 8abfb3c | Accepted: typecheck/test(659)/format:check re-run; Subpath+comment, listed tmpfs options with CLI captures, `complete(reserveName)` replaces count guard |
| 06 | Agent Docker objects file | DONE (concern recorded) | 3d5ef36 | Accepted: typecheck/test(661)/format:check re-run; renames + no-write reads verified. Observation: task 04's failed-load retry branch is now defensive-only under D1+F7; its old test replaced by a D1 empty+warning test. Record for task 15. |
| 07 | Paseo home and Docker access split | DONE | 7878bac, 80354b6 | Accepted: typecheck/test(662)/format:check re-run; split, value-object signatures, memoized files, 36-line createDockerAccess verified |
| 08 | Docker daemon proxy split | DONE | 8af4800 | Accepted: typecheck/test(662)/format:check re-run; six files ≤246 lines, test glob added, no assertions changed, no cycle. Finding for task 12 was corrected in task 12. |
| 09 | Docker API path and route path | DONE | 600b5e0 | Accepted: typecheck/test(662)/format:check re-run; old-name grep empty, glossary term added verbatim, new modules have exact headers |
| 10 | Field policies and shared helpers | DONE | e40f00a, ad197f0 | Accepted: typecheck/test(662)/format:check re-run; no old names/copies, no import cycle, exact headers |
| 11 | Supported provider | DONE | b71c751 | Accepted: typecheck/test(662)/format:check re-run; covered grep empty, glossary term added verbatim, module renamed with glossary name |
| 12 | File organisation | DONE | 5fff097 | Accepted: typecheck/test(662)/format:check re-run; 67-file audit in task 15, headers/order fixed, bodies ≤36 lines, proxy-body leaf added, nono.ts 360 justified |
| 13 | Test assertions | DONE | b2cc92b | Accepted: typecheck/test(662)/format:check re-run; all five assertion fixes present (status+reason, password case, exact proxy messages, duplicate proof removed, structuredClone fixtures) |
| 14 | Documentation | DONE (concern recorded) | 46cbfad, 849e99b | Accepted: docs diff matches all threads and final tree. Final reconciliation fixed `features/index.md` ("Docker resources"→"Docker objects") and added `format:check` to README's gate list in 849e99b. Expected grep exception: `CONTEXT.md:36` `_Avoid_` line is mandated verbatim by task 11; only ADR 0001/0002 plus glossary `_Avoid_` lines match. |
| 15 | Full gate | DONE | 22a8dee, ceb25be | Gate rerun by controller on final head ceb25be: typecheck 0, test 662 pass, format:check 0, build 0, test:integration 12 pass (plugin running + real sandboxed Docker turn). Dependency check and audit recorded. |

## Changed-code audit notes (accumulated for task 15)

### Task 02 (commit eb6744f)
- Exported declarations: `request-policy/docker-route-policy.ts:65` `DockerRoutePolicy` (+ documented `upgrade?: true`); `route-policies/container-operation-route-policies.ts:40` `containerOperationRoutePolicies` (attach sets upgrade); `route-policies/exec-route-policies.ts:42` `execRoutePolicies` (exec-start sets upgrade); `test/fake-docker-daemon.ts:14` `ForwardedRequest` (+ headers); `:25` `FakeDockerDaemon` (+ upgradeReply, closedUpgrades); `:64` `startFakeDockerDaemon` (body changed).
- Bodies >40 lines: `docker-daemon-proxy.ts:412` `handleUpgrade` (~43-line body) retained — sequential match/guard/read/decide/refuse-or-pipe flow; task 08/12 own splitting. `fake-docker-daemon.ts:64` `startFakeDockerDaemon` (72) and `:137` `answer` (85) retained — single fixture composition / declarative dispatch; test-only, new upgrade state shared. `pipeUpgrade` 38-line body, under threshold.
- Changed TS files (purpose/order/size): `docker-route-policy.ts` (118, conforms), `container-operation-route-policies.ts` (189, conforms), `exec-route-policies.ts` (112, conforms); `docker-daemon-proxy.ts` (619), `fake-docker-daemon.ts` (312), `docker-daemon-proxy.test.ts` (685) retain pre-existing missing headers/order and >250 lines, justified by this task's current-shape constraint and shared fixtures; `docker-route-policies.test.ts` (71, conforms).
- New modules/types: none. `upgrade` property named after the HTTP upgrade effect; fake-daemon fields named after transport effects. No new domain term coined.

### Task 03 (commit b6a059b)
- Exported declarations: `volume-name.ts:15` `GENERATED_VOLUME_NAME_PREFIX`; `:27` `isGeneratedVolumeName`; `agent-docker-objects.ts:55` `reserveAnonymousVolumeName` JSDoc; `:68` `createAgentDockerObjects` JSDoc (signatures unchanged).
- Bodies >40 lines: none changed; largest 14 lines. No exception required.
- Changed TS files (purpose/order/size): `volume-name.ts` (29, type→constant→functions; no purpose header, pre-existing), `agent-docker-objects.ts` (170, pre-existing order retained; no purpose header, task 12 owns), `volume-route-policies.ts` (137, header present, conforms), `value-objects.test.ts` (157), `agent-docker-objects.test.ts` (149), `volume-route-policies.test.ts` (365, pre-existing >250, one coherent route-family suite sharing pipeline helpers).
- New modules/types: none. New exports named after their concrete effect (reserved prefix and predicate); no glossary term invented.

### Task 04 (commits 4fb6154, e9752a6)
- Exported declarations: `fake-docker-daemon.ts:25` `FakeDockerDaemon` (+ `createReply`); `:71` `startFakeDockerDaemon` (body only); `docker-daemon-client.ts:25` new `DockerApiVersionLookup`; `:43` `DockerDaemonClient.newestApiVersion` contract; `:61` `createDockerDaemonClient`; `agent-docker-objects-file.ts:36` `agentDockerObjectsFiles` (body only); proxy has no exported declaration changes.
- Bodies >40 lines: `fake-docker-daemon.ts:71` `startFakeDockerDaemon` (72) retained — single test-fixture composition, pre-existing, test-only. No production body >40 lines changed.
- Changed TS files (purpose/order/size): `docker-daemon-proxy.ts` (682), `docker-daemon-client.ts` (136), `agent-docker-objects-file.ts` (196), `fake-docker-daemon.ts` (339), `docker-daemon-proxy.test.ts` (755), `agent-docker-objects-file.test.ts` (280) — all retain pre-existing purpose-header/order gaps; >250 files justified as one proxy, shared fake daemon, or coherent suites; tasks 08/12 own splitting/headers.
- New exported type: `DockerApiVersionLookup` named after the concrete effect (daemon API-version lookup with reason), transport code, not a glossary concept. Helpers named after concrete effects. No glossary term coined.

### Task 05 (commits d6577f4, 2b3065a, 8abfb3c)
- Exported declarations: `docker-policy-decision.ts:9` `BodyNeedingVolumeNames` (now `complete(reserveName)`); `anonymous-volumes.ts:16` `allowWithAnonymousVolumes`; `host-config-fields.ts:20` `hostConfigFields` (Tmpfs wired); `tmpfs-fields.ts:33` `tmpfsField` (new); `:52` `tmpfsOptionsField` (new). No exported declaration change in `mount-fields.ts` or the proxy.
- Bodies >40 lines: none changed; longest 24 lines. No exception needed.
- Changed TS files: `mount-fields.ts` (125, header/order conforms), `host-config-fields.ts` (65, conforms), `tmpfs-fields.ts` (97, new, required header, conforms), `anonymous-volumes.ts` (85, conforms), `docker-policy-decision.ts` (52, conforms), `docker-daemon-proxy.ts` (685, pre-existing no header/mixed concerns, only one private helper changed; task 08/12 own split), `container-create-policy.test.ts` (897, existing suite >250), `anonymous-volumes.test.ts` (205, conforms), `docker-cli-requests.test.ts` (192, conforms).
- New module: `tmpfs-fields.ts`, named after its concrete effect (listed tmpfs options only); exports `tmpfsField`/`tmpfsOptionsField` after the Docker API fields they police. No new exported type and no glossary term coined.

### Task 06 (commit 3d5ef36)
- Exported declarations: `agent-docker-objects-file.ts:25` `AgentDockerObjectsFiles.getOrCreate` (renamed from `load`, doc updated); `:40` `agentDockerObjectsFiles` (JSDoc updated); `docker-access.ts` call sites only.
- Bodies >40 lines: none changed; largest 34 lines. No exception needed.
- Changed TS files: `agent-docker-objects-file.ts` (212, pre-existing header/order gaps retained for task 12), `docker-access.ts` (346, pre-existing >250, split is task 07), `agent-docker-objects-file.test.ts` (305), `docker-access.test.ts` (295), `docker-daemon-proxy.test.ts` (755) — test files with caller renames and the two new/adapted tests.
- New modules/types: none. `getOrCreate` and `cachedAgentDockerObjects` are D7/D1-mandated effect names; no glossary term invented.
- Observation: task 04's failed-load cache-eviction branch is now unreachable through filesystem errors (D1 treats unreadable files as empty; reads never write). Retained as defense-in-depth; its test replaced by "an agent whose file path cannot be read loads as empty and is reported". No correctness defect; record in task 15.

### Task 07 (commits 7878bac, 80354b6)
- Exported declarations: `paseo-home.ts:19` `resolvePaseoHomeDirectory` (moved); `opencode-runtime-directory.ts:17` `resolveOpenCodeRuntimeDirectory`; `docker-access.ts:22/37/61` `DockerAccessDependencies`, `DockerAccess`, `createDockerAccess`; `docker-daemon-socket.ts:11/21` `DockerDaemonSocket`, `createDockerDaemonSocket`; `agent-proxy-registry.ts:19/29/48/82` `AgentProxyRegistry`, `AgentProxyRegistryDependencies`, `createAgentProxyRegistry`, `dockerDaemonProxySocketPath` (DirectoryPath+AgentId→UnixSocketPath); `agent-docker-objects-removal.ts:15/21/38` `AgentDockerObjectsRemoval`, deps, factory; `archived-agent-clean-up.ts:13/21/39` `ArchivedAgentCleanUp`, deps, factory.
- Bodies >40 lines: none changed; largest `createDockerAccess` 36 lines. No exception needed.
- Changed TS files: all new modules have purpose headers/order and are under 250 (`paseo-home.ts` 52, `docker-daemon-socket.ts` 37, `agent-proxy-registry.ts` 114, `agent-docker-objects-removal.ts` 99, `archived-agent-clean-up.ts` 84, `docker-access.ts` 114, `paseo-home.test.ts` 172, `opencode-runtime-directory.test.ts` 196); `docker-access.test.ts` (295) and `plugin-entrypoint.test.ts` (257) retain pre-existing >250 with shared-fixture justification; `opencode-runtime-directory.ts` (46) retains pre-existing missing header for task 12.
- New modules/types named after single jobs or existing glossary terms (Docker daemon proxy, Agent Docker object, Docker access); no new glossary term coined. `docker-daemon-socket.ts:32` still says "covered agents" — task 11 owns that wording.

### Task 08 (commit 8af4800)
- Exported declarations: `docker-daemon-proxy.ts:20/32/45` `DockerDaemonProxyOptions`, `DockerDaemonProxy`, `startDockerDaemonProxy`; `docker-request-decision.ts:20/29/43/74/81` `DockerProxyContext`, `ForwardedDockerRequest`, `decideRequest`, `forwardedBodyText`, `forwardTarget`; `http-request-relay.ts:35/38/60/72` `BUFFERED_RESPONSE_LIMIT_BYTES`, `relayHttpRequest`, `failRequest`, `readStrictJsonBodyBytes`; `proxy-error-reply.ts:13/22/31/42/51/64` `ProxyErrorReply`, `deniedReply`, `unreachableReply`, `oversizedBodyReply`, `sendErrorReply`, `writeRawErrorReply`; `proxy-headers.ts:28/52/62` `forwardRequestHeaders`, `daemonReplyHeaders`, `rawResponseHead`; `upgrade-request-relay.ts:32/53` `relayUpgradeRequest`, `failUpgrade`.
- Bodies >40 lines: none; largest `joinUpgradedStreams` 33 lines. No exception needed.
- Changed TS files: all six new proxy files have purpose headers/order and are 69–246 lines; `agent-proxy-registry.ts` import path only; moved test has import-path edits only. No >250 production file.
- New modules/types named after the glossary's Docker daemon proxy/deny or concrete effects; no new glossary term coined. `ProxyErrorReply.kind` "error" replaces "refusal" per task; messages/statuses unchanged.
- Finding for task 12: `upgrade-request-relay.ts:17` imports `BUFFERED_RESPONSE_LIMIT_BYTES`/`readStrictJsonBodyBytes` from sibling `http-request-relay.ts`; task table omitted a shared leaf module. No cycle, behaviour preserved; corrected in task 12.

### Task 09 (commit 600b5e0)
- Exported declarations: `docker-api-path.ts:11/20` `DockerApiPath`, `parseDockerApiPath`; `docker-route-path.ts:18/25/41/70` `TargetDockerObject`, `DockerRoutePathMatch`, `matchDockerRoutePath`, `dockerRoutePathsOverlap`; `docker-route-policy.ts:50/65/89/100/114` `DaemonResponseContext`, `DockerRoutePolicy`, `DockerRouteMatch`, `ParsedDockerRequest`, `ReviewedDockerRequest`; `docker-field-policy.ts:12` `DockerFieldPolicy`; `docker-request-policy.ts:58/84/87/90` `createDockerRequestPolicy` + stage consts; `docker-field-policies.ts:149/162/167/172` `reviewFields`/`forwardFields`; `agent-docker-object-checks.ts:15/27/39/62` params; `docker-request-decision.ts:46` `decideRequest`. Others: internal lambdas/field accesses only.
- Bodies >40 lines: none; `judgeRequestIn` 41 physical lines incl. 4-line signature, 34-line body. No exception needed.
- Changed TS files: new `docker-api-path.ts` (41) and `docker-route-path.ts` (188) have exact headers/order; `docker-request-policy.ts` (327) and `docker-field-policies.ts` (262) >250 with exceptions (tasks 12/10 own their splits); other production files 27–249 with headers/order retained; changed tests are pre-existing suites touched only for context field rename. Old `docker-path.ts`/test pair removed with `git rm`.
- New modules/types named after concrete parsing/matching effects; `TargetDockerObject` matches the glossary term added verbatim. No other glossary term coined. `ForwardedDockerRequest.resolved` and `DockerObjectResolution.resolved` intentionally unchanged (outside rename scope).

### Task 10 (commits e40f00a, ad197f0)
- Exported declarations: `docker-field-policy-combinators.ts:16/19/25/33/44/59/84` `unrestricted`, `mustBeEmpty`, `text`, `oneOf`, `nestedFields`, `listOf`, `objectKeyedBy`; `request-fields.ts:17/42/55/60/65` `collectFieldReferences`, `reviewFields`, `forwardFields` overloads/impl; `agent-docker-object-checks.ts:15` `isAgentContainer`; `docker-route-path.ts:90/104` `targetContainerReference`, `targetExecId`. Import-only files unchanged.
- Bodies >40 lines: none changed; longest 36 lines incl. signature. No exception needed.
- Changed TS files: new `docker-field-policy-combinators.ts` (130) and `request-fields.ts` (144) have exact headers/order, under 250; `agent-docker-object-checks.ts` (81), `docker-route-path.ts` (214) and all import-only files 36–245 with headers/order retained; `docker-request-policy.ts` (327) >250 pre-existing, task 12 owns split; old `docker-field-policies.ts`/test pair replaced by splits.
- New modules named after the glossary terms **Docker field policy** and **Request field** plus their concrete effects; no new exported types; no glossary term coined. Helpers named after ownership/target effects.

### Task 11 (commit b71c751)
- Exported declarations: `supported-provider.ts:6` `OPENCODE_PROVIDER` (doc reworded), `:14` `isSupportedProvider` (renamed from `isCoveredOpening`, signature/rule unchanged); `apply-profile.ts:11/36` `ApplyProfileOptions`/`applyProfile` (docs + call); `nono.ts:65` `buildNonoLaunchCommand` (doc); `docker-daemon-socket.ts:21` `createDockerDaemonSocket` (warning text); `index.server.ts:39` `contribution` (docs + call).
- Bodies >40 lines: none changed (`applyProfile` 36, test callbacks ≤28). No exception needed.
- Changed TS files: `supported-provider.ts` (16, new header, conforms), `index.server.ts` (39), `docker-daemon-socket.ts` (39), `apply-profile.ts` (112) conform; `nono.ts` (355) retains pre-existing order/size for wording-only change (task 12 owns); test files are wording-only with pre-existing sizes.
- New module/export: `supported-provider.ts`/`isSupportedProvider` named after the new glossary term **Supported provider**, added verbatim; no other term coined. "discovered"→"found" in a comment to satisfy the substring grep; no behavior change.

### Task 12 (commit 5fff097)
- Exported declarations: `proxy-body.ts:10/16` `BUFFERED_RESPONSE_LIMIT_BYTES`, `readStrictJsonBodyBytes` (moved to new leaf); `docker-forward-path.ts:15` `forwardPath`; `docker-route-path.ts:122` `dockerObjectReferencesInPath`; `docker-route-policy.ts:127` `assertNoOverlappingRoutePolicies`; `request-fields.ts:77` `reviewRequestFields` (all moved/exposed existing helpers). No new exported type or signature change.
- Bodies >40 lines: none remain; largest 36 lines (`createDockerAccess`). `resolveDockerObjectReferences` 44→26, `agentContainerReference` 44→13, `judgeRequestIn` review step extracted. No exception needed.
- Changed TS files: full 67-file Step 1 list with per-item header/order/lines/body disposition recorded in `tasks/15-full-gate.md`; 29 files edited. All ≤250 except `nono.ts` (360), justified by one nono prerequisite-to-launch pipeline sharing a 30 s deadline and `packPull` coordination. Task 08 sibling-import finding corrected via `proxy-body.ts` leaf.
- New modules: `proxy-body.ts` (shared body byte limits/strict-JSON body reading) and `docker-forward-path.ts` (forwarded Docker API path); concrete effect names, no glossary term coined.
