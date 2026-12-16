# 14 — Full gate and audit record

**Objective:** The whole verification gate passes on the round's final commit, and its results
and the changed-code audit are recorded in this file.

**Branch:** `feature/14-docker-access`.

**Findings:** round 04 gate and changed-code audit.

**Dependencies:** tasks 01–13.

**Files (modify):** this file only, plus any fix a failing command requires (one commit per fix).

## Steps

- [ ] **Step 1: Gate**, in order, from a clean tree: `pnpm run typecheck`, `pnpm test`,
  `pnpm run format:check`, `pnpm build`, `pnpm test:integration`. Each must exit 0. A command
  that cannot run (Docker, kernel enforcement, artifact) is recorded as unavailable with the exact
  command and exit code; it is not a pass.
- [ ] **Step 2: Record** below the head commit, each command's exit code, and the unit test count.
- [ ] **Step 3: F1 evidence.** Record whether task 01's new test failed before its fix (crash path
  proven) or passed (only the close path proven), from task 01's commit or by checking out its
  parent and running that one test.
- [ ] **Step 4: Dependency check.** No import cycle; no route-policy module imports another;
  nothing under `src` except the Docker daemon proxy imports
  `request-policy/docker-request-policy.ts`. Record the commands and results.
- [ ] **Step 5: Changed-code audit** (`docs/CODING_GUIDELINES.md`, "Changed-code audit") for
  `git diff 03f2248..HEAD -- src test`: each changed exported declaration with path and line;
  each changed function-like body over 40 physical lines; each changed file's purpose, section
  order, and split-or-justify note over about 250 lines; each new module and exported type with
  the glossary term or effect it is named after.
- [ ] **Step 6: Commit** this file:
  `git commit -m "docs: record review round 04 gate results and audit"`.

## Results

### Gate (Steps 1–2)

Head commit: `c404ac27d22deebe729635c3ea065442eef3c053` (`docs: say docker cp works and why leftover Docker objects need removal`). Tree clean except the controller-owned untracked ledger `plans/2026-12-12-docker-access/review-rounds/04/PROGRESS.md`, which was left untouched. Commands ran in order on that commit:

| Command | Exit code | Output |
|---|---:|---|
| `pnpm run typecheck` | 0 | `$ tsc --noEmit -p tsconfig.json` — passed. |
| `pnpm test` | 0 | Passed: 614 tests, 614 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (duration ~4.8 s). |
| `pnpm run format:check` | 0 | `$ prettier --check "src/**/*.ts" "test/**/*.ts"` — `All matched files use Prettier code style!` |
| `pnpm build` | 0 | `$ node scripts/build.mjs` — passed. |
| `pnpm test:integration` | 0 | Passed: 12 tests, 12 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (duration ~61.9 s). Docker and kernel enforcement ran; no command was unavailable. |

Role-doc / integration note: `docs/agents/implement.md` requires plugin reload/status and a real sandboxed turn for sandbox behaviour changes. `pnpm test:integration` satisfied that on its disposable daemon: its `plugin lifecycle` output records `installExitCode: 0`, `reloadExitCode: 0`, `reload.status: "running"`, `listExitCode: 0`, `listedPlugin.status: "running"`; the scenario `a sandboxed agent uses Docker without host access` passed, as did `denied paths outside the workspace stay denied`, `a linked worktree agent can run read-only git commands`, `opening an OpenCode agent applies the official profile`, and `agents and the disposable daemon stop cleanly`. `paseo plugin reload nono-paseo` was not run on the live daemon, per `docs/TESTING.md` (reload/status, real turns, and cleanup stay on the disposable daemon). All five gate commands were available and exited 0; no fix commit was required.

### F1 evidence (Step 3)

Task 01 (commit `15e59a68dcbca4f859ccf9470bb35df29c1aac16`, test currently `test/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.test.ts:245`) added `a client that leaves while its exec start is being checked never opens a daemon stream`. Before its fix, the test FAILED on the "no daemon stream" assertion (`assert.deepEqual(fixture.daemon.upgrades, [])`): the close/leave path is runtime-proven. The crash path was NOT runtime-proven: a client reset over the Unix socket produced `end`/`readableEnded` rather than an `error`/`close` event, so the uncaught-exception assertion did not distinguish the fixed and unfixed trees. The fix is retained for the proven close/leave path and as the guard for the unproven crash path.

### Dependency check (Step 4)

- **No import cycle:** a temporary Node import-graph check over all 68 `src/**/*.ts` files (resolving every relative `from "..."` import, including type-only imports) printed `no import cycles in 68 src files` and exited 0; the script was removed before commit. `grep -rn "^import" src/runtime-security/docker-access/request-policy | wc -l` printed `189` import lines; reading them confirms dependencies point one way (value objects → shared helpers → feature modules → entrypoint). Reverse-import check `grep -rnE "from ['\"].*(docker-daemon-proxy|agent-proxy-registry|archived-agent-clean-up|agent-docker-objects-removal|docker-access\.ts|paseo-home|supported-provider)" src/runtime-security/docker-access/request-policy src/runtime-security/agent-id.ts src/runtime-security/docker-access/agent-docker-objects.ts src/runtime-security/docker-access/agent-docker-objects-file.ts src/runtime-security/docker-access/strict-json.ts src/runtime-security/docker-access/volume-name.ts src/runtime-security/docker-access/unix-socket-path.ts src/runtime-security/docker-access/docker-object-id.ts src/runtime-security/docker-access/docker-object-reference.ts src/runtime-security/docker-access/docker-api-version.ts` exited 1 with no matches.
- **No route-policy module imports another:** `grep -rnE "from ['\"][^'\"]*(docker-route-policies|container-operation-route-policies|daemon-route-policies|exec-route-policies|image-route-policies|network-route-policies|volume-route-policies|container-create-policy)" src/runtime-security/docker-access/request-policy/route-policies --include='*.ts'` exited 1 with no output. The only cross-imports inside `route-policies/` are the `container-create` field-policy helper modules importing sibling field-policy helpers (`host-config-fields.ts:11-13`, `mount-fields.ts:13`, `container-config-fields.ts:4-6`, `container-create-policy.ts:13-14`); route-policy modules import only the shared `docker-route-policy.ts` contract and shared request-policy/value-object modules.
- **Only the Docker daemon proxy imports `request-policy/docker-request-policy.ts`:** `grep -rn "docker-request-policy" src --include='*.ts'` exited 0 with four matches, all under `src/runtime-security/docker-access/docker-daemon-proxy/`: `docker-request-decision.ts:11`, `proxy-body.ts:2`, `http-request-relay.ts:6`, `upgrade-request-relay.ts:9`.

### Changed-code audit (Step 5)

Scope: `git diff 03f2248..HEAD -- src test` (57 files: 29 under `src/`, 28 under `test/`; `2093 insertions(+), 2078 deletions(-)`). No audit correction was made: this task's file scope allows only this record plus a gate-failure fix, and all gate commands passed. Every item below is retained with the correction or concrete exception stated. Line numbers are on `HEAD` (`c404ac2`).

Exception codes used below:

- **T1 (test layout):** test modules have no production exported entrypoint contract; shared fixtures/constants are hoisted above the tests that consume them because they are shared across many cases, and moving them below the first caller would split the test list. Retained for test readability.
- **T2 (test adjacency):** a test-local constant or helper sits immediately before/after the tests that use it, following caller-above-callee adjacency where a single test consumes it. Retained for test readability.
- **S1 (shared test-support layout):** test-only support modules interleave exported fixture/helper declarations with private fixture factories and constants (and constants before interfaces); they export no production contract, and declarations are grouped by fixture family. No production code depends on their ordering; retained as shared test infrastructure.
- **S2 (fake-daemon layout):** the fake daemon fixture places its private fixture shapes and exported constants/factory by the order the fixture state is declared, not production section order; test-only module, retained for fixture readability.
- **O1:** `test/runtime-security/docker-access/value-objects.test.ts` has no purpose header comment; the file was changed only by one test-title wording line (the header was already absent before this round), and this task's scope does not permit editing test files. Recorded as an audit observation/concern, not corrected here.

#### (a) Changed exported TypeScript declarations (60)

`src/` (36):

- `src/runtime-security/docker-access/agent-docker-objects-removal.ts:21` — `AgentDockerObjectsRemovalDependencies` member renamed `agentDockerObjectsFilesOnce` → `loadAgentDockerObjectsFiles` (:27), hiding promise caching (F6); doc reduced to the contract. Retained; no further correction.
- `src/runtime-security/docker-access/agent-docker-objects-removal.ts:35` — `createAgentDockerObjectsRemoval` body calls `deps.loadAgentDockerObjectsFiles()` (:42); signature unchanged. Retained.
- `src/runtime-security/docker-access/agent-proxy-registry.ts:32` — `AgentProxyRegistryDependencies` member renamed `loadAgentDockerObjectsFiles` (:40), same F6 correction. Retained.
- `src/runtime-security/docker-access/agent-proxy-registry.ts:48` — `createAgentProxyRegistry` body calls the renamed dependency (:99); signature unchanged. Retained.
- `src/runtime-security/docker-access/archived-agent-clean-up.ts:21` — `ArchivedAgentCleanUpDependencies` member renamed `loadAgentDockerObjectsFiles` (:25), same F6 correction. Retained.
- `src/runtime-security/docker-access/docker-access.ts:61` — `createDockerAccess` body uses the renamed dependency loader (:64, :69, :74, :78) and the private memoizer's `pendingFiles` name; export contract unchanged. Retained.
- `src/runtime-security/docker-access/docker-daemon-client.ts:66` — new exported `DaemonReplyTooLargeError` (carries `limitBytes`) so an oversized buffered daemon reply is recognised distinct from unreachable (F17). Retained.
- `src/runtime-security/docker-access/docker-daemon-client.ts:103` — `readBody` renamed from `collectBody` and throws `DaemonReplyTooLargeError` when the byte limit is exceeded. Retained.
- `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts:38` — `ForwardedDockerRequest.request` type changed from `ParsedDockerRequest` to `DockerRequest` (:42). Retained.
- `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts:54` — `decideRequest` reads the request before the daemon version lookup so daemon-independent denials work while unreachable (F18), relays `daemon-error` resolutions (F19/D6), and passes `daemonApiVersion` to `judgeDockerRequest`. Retained.
- `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts:35` — `relayHttpRequest` uses `isDeny` and renamed `forwardOrError`. Retained.
- `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts:59` — `failRequest` answers `DaemonReplyTooLargeError` with `oversizedDaemonReplyReply` instead of unreachable (F17). Retained.
- `src/runtime-security/docker-access/docker-daemon-proxy/proxy-error-reply.ts:14` — `ProxyErrorReply` doc comment widened to cover relayed daemon lookup errors and oversized daemon replies; shape unchanged. Retained.
- `src/runtime-security/docker-access/docker-daemon-proxy/proxy-error-reply.ts:48` — new `daemonLookupErrorReply` relays a daemon lookup error status/message and warns (F19/D6). Retained.
- `src/runtime-security/docker-access/docker-daemon-proxy/proxy-error-reply.ts:68` — new `oversizedDaemonReplyReply` builds the 502 too-large daemon-reply message (F17). Retained.
- `src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts:33` — `relayUpgradeRequest` installs the socket `error` listener on arrival and checks `clientHasLeft` before/after `decideRequest` (F1). Retained.
- `src/runtime-security/docker-access/docker-object-resolution.ts:26` — `DockerObjectResolution` changed to a `kind: "resolved" | "unreachable" | "daemon-error"` union carrying status/message/lookupPath for daemon errors (F19/D6). Retained.
- `src/runtime-security/docker-access/docker-object-resolution.ts:44` — `resolveDockerObjectReferences` now returns the new union and only treats 404 as absent; other non-200 answers become `daemon-error`. Retained.
- `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts:29` — `Allow.decision: "allow"` replaces `outcome` (D1). Retained.
- `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts:35` — `Deny.decision: "deny"` replaces `outcome` (D1). Retained.
- `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts:42` — `DockerPolicyDecision` doc updated to "decision"; type unchanged. Retained.
- `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts:48` — new `isDeny` type guard replacing `"outcome" in x` checks (D1). Retained.
- `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts:53` — `allow` returns `decision: "allow"`. Retained.
- `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts:58` — `deny` returns `decision: "deny"`. Retained.
- `src/runtime-security/docker-access/request-policy/docker-request-policy.ts:55` — `createDockerRequestPolicy` contract changed: `readDockerRequest` no longer takes `daemonApiVersion`; `judgeDockerRequest` takes it, moving unversioned `forwardVersion` resolution to judging (F18). Retained.
- `src/runtime-security/docker-access/request-policy/docker-request-policy.ts:87` — `readDockerRequest` doc and inferred contract updated (daemon-independent read). Retained.
- `src/runtime-security/docker-access/request-policy/docker-request-policy.ts:93` — `judgeDockerRequest` doc and inferred signature updated with `daemonApiVersion`. Retained.
- `src/runtime-security/docker-access/request-policy/docker-route-path.ts:31` — `DockerRoutePathMatch` discriminant `outcome: "match" | "malformed" | "none"` becomes `kind: "matched" | "malformed" | "unmatched"` (D1/F5). Retained.
- `src/runtime-security/docker-access/request-policy/docker-route-path.ts:47` — `matchDockerRoutePath` parameter `template` → `routePath` and body returns `kind` matches (F5). Retained.
- `src/runtime-security/docker-access/request-policy/docker-route-path.ts:76` — `dockerRoutePathsOverlap` parameters `left`/`right` → `firstRoutePath`/`secondRoutePath` and private helpers renamed in route-path terms (F5). Retained.
- `src/runtime-security/docker-access/request-policy/docker-route-path.ts:115` — `targetContainerReference` doc wording "path template" → "route path"; contract unchanged. Retained.
- `src/runtime-security/docker-access/request-policy/docker-route-path.ts:129` — `targetExecId` doc wording "path template" → "route path"; contract unchanged. Retained.
- `src/runtime-security/docker-access/request-policy/docker-route-policy.ts:50` — `DaemonResponseContext.request` type changed to `DockerRequest` (:52). Retained.
- `src/runtime-security/docker-access/request-policy/docker-route-policy.ts:100` — `ParsedDockerRequest` renamed `DockerRequest` (F4); `forwardVersion` removed because judging now derives it (F18). Retained.
- `src/runtime-security/docker-access/request-policy/request-fields.ts:43` — `reviewFields` denial wording changed from "unreviewed" to "unknown" (D5). Retained.
- `src/runtime-security/docker-access/request-policy/request-fields.ts:77` — `reviewRequestFields` parameter type `DockerRequest` (was `ParsedDockerRequest`); same wording change in the body. Retained.

`test/` (24):

- `test/runtime-security/docker-access/fake-docker-daemon.ts:30` — `FakeDockerDaemon` interface gained `closedHeldWaits`, `holdExecLookups`, `heldExecLookups`, `releaseExecLookups`, `volumeListPaddingBytes`, and `failLookup` for task 01/02/03/12 fixtures (:39-63). Retained.
- `test/runtime-security/docker-access/fake-docker-daemon.ts:88` — `startFakeDockerDaemon` factory body updated for those fixture controls; signature unchanged. Retained.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:41` — new `OTHER_CONTAINER_ID` constant.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:42` — new `UPGRADE_HEADERS` constant.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:44` — new `ProxyFixture` interface.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:51` — new `ProxyReply` interface.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:58` — new `temporaryDirectory`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:66` — new `daemonClientFor`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:70` — new `proxySocketPathIn`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:74` — new `startFixture`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:96` — new `send`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:137` — new `anonymousVolumeNameFor`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:143` — new `messageOf`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:147` — new `createAgentContainer`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:163` — new `rawRequest`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:167` — new `openRawConnection`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:174` — new `textUntil`.
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:191` — new `withTimeout`.
- `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts:200` — `assertAllowsForwarding` body reads `decision.decision` (D1). Retained.
- `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts:222` — `assertDenies` gained optional `message` context and reads `decision.decision`. Retained.
- `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts:236` — new `RequestOptions` interface.
- `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts:243` — new `DecideOptions` interface.
- `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts:252` — new `requestPolicyFor` pipeline helper (D3/F12 shared helper).
- `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts:284` — new `forwardedQuery` helper.

`proxy-test-support.ts` is a new shared fixture module; its declarations were created in task 09 to remove copies across proxy test files (D3/F12). No further correction for any of the above.

#### (b) Changed function-like bodies over 40 physical lines (3)

No changed `src/` function-like body exceeds 40 physical lines (checked across the diff; the changed source bodies are smaller, e.g. `decideRequest` 54–90, `resolveDockerObjectReferences` 44–69, `dockerRoutePathsOverlap` 76–109). The changed bodies over 40 lines are all in test support:

- `test/runtime-security/docker-access/docker-daemon-proxy/agent-docker-object-changes.test.ts:105` — test callback body lines 105–155 (51 lines), `an exec instance created before the plugin restarted can still be started`. Concrete sequential readability exception: it narrates one restart sequence (create temp dir/daemon, restart proxy, open raw upgrade connection, stream `hello after restart`, assert one upgrade); the inner `startProxy` helper is already extracted and the remaining arrange/act/assert order is the proof. Retained.
- `test/runtime-security/docker-access/fake-docker-daemon.ts:88` — `startFakeDockerDaemon` body lines 88–179 (92 lines, declaration line 88). Concrete declarative exception: it assembles the fixture state maps/sets and server handlers that share one closure in a single factory; splitting would require exporting mutable fixture state across modules or duplicating the shared maps. Retained.
- `test/runtime-security/docker-access/fake-docker-daemon.ts:182` — `answer` body lines 192–281 (90 lines; declaration line 182, `{` line 192). Concrete declarative exception: it is one switch over the fake daemon's route table with short route cases; extracting each case would scatter a small fake router and hide which routes the stand-in answers. Retained.

#### (c) Changed TypeScript files (57)

`src/` (29):

| File | Stated purpose (header) | Order | Lines | Split / justification (>~250) and changes |
|---|---|---|---:|---|
| `src/runtime-security/docker-access/agent-docker-objects-removal.ts` | Removes an archived agent's Docker objects, containers then networks then volumes | follows | 96 | —; dependency rename only. |
| `src/runtime-security/docker-access/agent-proxy-registry.ts` | Per-agent registry of Docker daemon proxies; starts once, stops on shutdown | follows | 114 | —; dependency rename only. |
| `src/runtime-security/docker-access/archived-agent-clean-up.ts` | Plugin-start clean-up of archived and missing agents' Docker objects | follows | 81 | —; dependency rename only. |
| `src/runtime-security/docker-access/docker-access.ts` | Docker access lifecycle for one plugin process (socket, registry, removal, clean-up) | follows | 118 | —; private cache name and dependency rename. |
| `src/runtime-security/docker-access/docker-daemon-client.ts` | Client for the host Docker daemon's unix socket (JSON lookups, API version, forwarding) | follows | 155 | —; new exported error class placed with exported types before constants. |
| `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts` | Decides what the proxy does with one matched Docker request | follows | 137 | —; header updated for read-first decision and lookup errors. |
| `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts` | Relays one plain HTTP Docker request through policy and daemon | follows | 232 | —; stream teardown and oversized-reply handling; private helpers after exports. |
| `src/runtime-security/docker-access/docker-daemon-proxy/proxy-error-reply.ts` | Proxy error replies and their plain HTTP/raw-socket writers | follows | 95 | —; two new reply constructors; `BYTES_PER_MIB` with constants. |
| `src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts` | Relays one Docker upgrade request and joins upgraded streams | follows | 207 | —; socket guarded from arrival; private `clientHasLeft` after exported entry points. |
| `src/runtime-security/docker-access/docker-object-resolution.ts` | Proxy's Docker object lookups for one request | follows | 170 | —; resolution kinds and `lookUp`; private helpers after exported function. |
| `src/runtime-security/docker-access/request-policy/docker-field-policy-expressions.ts` | Reusable Docker field policy expressions | follows | 130 | —; renamed from `docker-field-policy-combinators.ts`; header updated, exported expressions unchanged. |
| `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts` | Docker policy decision: allow with request to forward, or denial with status/reason | follows | 60 | —; `decision` discriminant and `isDeny`; types before functions. |
| `src/runtime-security/docker-access/request-policy/docker-request-policy.ts` | Docker request policy pipeline: match, read path/query/body, judge | follows | 237 | —; read no longer needs daemon version; judge takes it; unknown wording. |
| `src/runtime-security/docker-access/request-policy/docker-route-path.ts` | Matches decoded path segments to a route path and detects overlapping paths | follows | 281 | Exceeds ~250 (281): retained; single concern (route path matching and overlap detection), all helpers are private token/path helpers used only here, splitting would export tightly coupled internal helpers or separate overlap logic from the matching it mirrors. |
| `src/runtime-security/docker-access/request-policy/docker-route-policy.ts` | Shape of a Docker route policy and of a request moving through the pipeline | follows | 142 | —; `DockerRequest` rename and `forwardVersion` removal. |
| `src/runtime-security/docker-access/request-policy/network-endpoint-fields.ts` | Reviewed endpoint settings of one network a container joins | follows | 36 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/request-fields.ts` | Applies a route's Docker field policies to request fields | follows | 172 | —; unknown wording; `DockerRequest` parameter. |
| `src/runtime-security/docker-access/request-policy/resource-limit-fields.ts` | Reviewed resource-limit request fields | follows | 39 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/container-config-fields.ts` | Reviewed top-level fields of a container create body | follows | 41 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/container-create-policy.ts` | Container create Docker route policy and what the daemon's reply records | follows | 48 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/host-config-fields.ts` | Reviewed `HostConfig` fields of a container create body | follows | 65 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/mount-fields.ts` | `Binds`, `Volumes`, and `Mounts` field policies of container create | follows | 125 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-create/network-mode-fields.ts` | Network mode fields of a container create | follows | 198 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts` | Route policies for operations on one container and the container list | follows | 180 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/daemon-route-policies.ts` | Route policies for the daemon's own endpoints and event stream | follows | 123 | —; `isDeny` adoption; header/order unchanged. |
| `src/runtime-security/docker-access/request-policy/route-policies/exec-route-policies.ts` | Route policies for exec instances | follows | 91 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts` | Route policies for registry, image, and build endpoints | follows | 165 | —; import path only. |
| `src/runtime-security/docker-access/request-policy/route-policies/network-route-policies.ts` | Route policies for network endpoints | follows | 245 | —; import path only; under 250. |
| `src/runtime-security/docker-access/request-policy/route-policies/volume-route-policies.ts` | Route policies for volume endpoints | follows | 137 | —; import path only. |

`test/` (28):

| File | Stated purpose (header) | Order | Lines | Split / justification (>~250) and changes |
|---|---|---|---:|---|
| `test/runtime-security/docker-access/agent-docker-objects-file.test.ts` | File-backed agent Docker object records: persistence, private storage, failed saves | T1 | 285 | Exceeds ~250: one file-record module + shared temp fixture; tests cover save/load/list of one module and splitting would duplicate the temp-directory fixture. |
| `test/runtime-security/docker-access/docker-daemon-proxy/agent-docker-object-changes.test.ts` | Proxy records containers, volumes, exec instances from agent requests, including rejected/unreadable/cut-off replies | follows | 155 | —; new split test file (task 09). |
| `test/runtime-security/docker-access/docker-daemon-proxy/daemon-version-and-reachability.test.ts` | Proxy advertised API version, unversioned forwarding, unreachable-daemon replies | follows | 89 | —; new split test file (task 09/11). |
| `test/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.test.ts` | Proxy socket setup and close lifecycle | follows | 54 | —; remaining lifecycle tests after split (task 09). |
| `test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts` | HTTP request relay: create/forward/deny, body limits, keep-alive, listing, wait headers, streamed/oversized replies | follows | 213 | —; new split test file (task 09). |
| `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts` | Fixtures shared by proxy tests: fake daemon/proxy on temp socket, HTTP/raw helpers, parsed replies | partial (S1) | 199 | —; new shared fixture module (task 09). |
| `test/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.test.ts` | Upgrade request relay: exec/attach streams, early bytes, refusals, socket resets | follows | 296 | Exceeds ~250: one relay module (`upgrade-request-relay.ts`, 207 lines) across 11 independent upgrade cases; splitting would scatter one relay's two-sided stream contract and duplicate fixture imports. |
| `test/runtime-security/docker-access/fake-docker-daemon.ts` | In-process stand-in for the host Docker daemon on a unix socket | partial (S2) | 398 | Exceeds ~250: one fake daemon protocol stand-in shared by all proxy tests; routes are short cases in one switch and state is closure-local; splitting would expose fixture internals. |
| `test/runtime-security/docker-access/request-policy/agent-docker-object-checks.test.ts` | Object-ownership checks a route policy's `decide` runs against the agent's objects | T1 | 152 | —; helper functions above tests. |
| `test/runtime-security/docker-access/request-policy/anonymous-volumes.test.ts` | Counting and assigning generated anonymous volumes of a reviewed container create body | T1 | 205 | —; fixtures above tests. |
| `test/runtime-security/docker-access/request-policy/container-create-policy.test.ts` | Container create route policy proved through the request policy pipeline | T1 | 856 | Exceeds ~250: one route policy (`containerCreatePolicy`) with 74 independent cases and shared local pipeline helpers; covers every field family of one route contract; splitting by field family would fragment the contract and duplicate helpers. |
| `test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts` | Container operation and container list route policies through the pipeline | T1/T2 | 342 | Exceeds ~250: one route-policy module (table-driven container operations + list shaping); constants are placed next to the cases that use them; splitting would duplicate the pipeline helper and operation table. |
| `test/runtime-security/docker-access/request-policy/daemon-route-policies.test.ts` | Daemon route policies through the Docker request policy pipeline | T1 | 157 | —; helper `eventQuery` above tests. |
| `test/runtime-security/docker-access/request-policy/docker-cli-requests.test.ts` | Requests Docker CLI 29 sends, proved allowed/forwarded with exact bodies | T1/T2 | 196 | —; request table above, helpers around the table-driven test. |
| `test/runtime-security/docker-access/request-policy/docker-field-policy-expressions.test.ts` | The Docker field policy expressions | T1 | 129 | —; renamed from combinators test; helpers below header. |
| `test/runtime-security/docker-access/request-policy/docker-object-field-policies.test.ts` | Field policy shared by routes whose fields name a container | T1 | 126 | —; local fixtures/helper above tests. |
| `test/runtime-security/docker-access/request-policy/docker-request-policy.test.ts` | Three-stage Docker request pipeline proved with fake route policies | T1/T2 | 401 | Exceeds ~250: one pipeline module with fake-policy helpers and cases; single concern; splitting would separate fake-policy setup from the cases it drives. |
| `test/runtime-security/docker-access/request-policy/docker-route-path.test.ts` | Matching Docker route paths to decoded segments and detecting overlaps | T1 | 98 | —; helper above tests. |
| `test/runtime-security/docker-access/request-policy/docker-route-policies.test.ts` | Route policy registry: construction, unique names, upgrades, unknown query parameters | follows | 74 | —; constant fixture above tests, private `concretePathFor` after its caller. |
| `test/runtime-security/docker-access/request-policy/exec-route-policies.test.ts` | Exec route policies through the Docker request policy pipeline | T1 | 186 | —; route table/helpers above tests. |
| `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts` | Registry, image, and build route policies through the pipeline | follows | 258 | Exceeds ~250: one image/registry route-policy module (165 source lines) with many short endpoint cases; single concern, splitting would scatter one module's route set. |
| `test/runtime-security/docker-access/request-policy/network-mode-fields.test.ts` | Network mode, namespace mode, and endpoint map fields of container create | T1 | 280 | Exceeds ~250: tests mirror one source field-policy module (`network-mode-fields.ts`, 198 lines) with three field groups; splitting would duplicate the shared field-policy fixtures. |
| `test/runtime-security/docker-access/request-policy/network-route-policies.test.ts` | Network route policies through the Docker request policy pipeline | follows | 505 | Exceeds ~250: one network route-policy module (`network-route-policies.ts`, 245 lines) covering all network endpoints with shared merge/list tables; single concern, splitting would duplicate the tables and route fixture. |
| `test/runtime-security/docker-access/request-policy/request-fields.test.ts` | Applying a route's Docker field policies to request fields | follows | 156 | —; tests only. |
| `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts` | Fixtures shared by request-policy tests: IDs, snapshot, daemon answers, fake policies, pipeline, assertions | partial (S1) | 363 | Exceeds ~250: one shared test-support module used across multiple request-policy test files; splitting would create several support modules or re-export fragments; single test-infrastructure concern, retained with S1 ordering exception. |
| `test/runtime-security/docker-access/request-policy/volume-route-policies.test.ts` | Volume route policies through the Docker request policy pipeline | follows | 262 | Exceeds ~250: one volume route-policy module (137 source lines) with short cases for create/list/inspect/remove; single concern, splitting would scatter one module's route set. |
| `test/runtime-security/docker-access/value-objects.test.ts` | **No purpose header**; tests cover value-object IDs, references, volume names, API versions, socket paths, agent key | O1 (otherwise tests only) | 157 | —; changed only by one test-title wording line; missing header recorded as O1 concern, not corrected in this task's scope. |
| `test/runtime-security/profile-application/nono.test.ts` | nono executable lookup, profile check, and automatic official pack pull before a launch | T1/T2 | 701 | Exceeds ~250: one nono prerequisite/launch/pack-pull pipeline with shared fake-nono fixtures; this round added only its purpose header and renamed a local `outcome` variable; splitting would duplicate the fake nono harness. |

#### (d) New modules and exported types (naming)

New/renamed modules from `git diff --name-status -M 03f2248..HEAD -- src test`:

- `src/runtime-security/docker-access/request-policy/docker-field-policy-expressions.ts` (renamed from `docker-field-policy-combinators.ts`) — named after the glossary term **Docker field policy**; "expressions" names the reusable field-policy expressions (F9 jargon fix).
- `test/runtime-security/docker-access/docker-daemon-proxy/agent-docker-object-changes.test.ts` — concrete effect: tests of the changes recorded for an agent's Docker objects from daemon replies; maps to the glossary term **Agent Docker object**.
- `test/runtime-security/docker-access/docker-daemon-proxy/daemon-version-and-reachability.test.ts` — concrete effects: advertised **Reviewed Docker API version**, unversioned forwarding, and unreachable-daemon replies.
- `test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts` — concrete effect/module: tests of the HTTP request relay (`http-request-relay.ts`).
- `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts` — concrete effect: shared fixtures/helpers for **Docker daemon proxy** tests.
- `test/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.test.ts` — concrete effect/module: tests of the upgrade request relay (`upgrade-request-relay.ts`).
- `test/runtime-security/docker-access/request-policy/docker-field-policy-expressions.test.ts` (renamed from `docker-field-policy-combinators.test.ts`) — named after the glossary term **Docker field policy** expressions, matching the renamed module.

New or renamed exported types introduced this round:

- `DaemonReplyTooLargeError` (`src/runtime-security/docker-access/docker-daemon-client.ts:66`) — infrastructure error named after the concrete effect: a daemon reply body exceeded the byte limit its reader buffers; carries `limitBytes`. Not a new domain term.
- `DockerRequest` (`src/runtime-security/docker-access/request-policy/docker-route-policy.ts:100`, renamed from `ParsedDockerRequest`) — names the Docker request after the first policy stage; maps to **Docker request policy** / **Request field** vocabulary and avoids the processing-step name (F4).
- `DockerObjectResolution` (`src/runtime-security/docker-access/docker-object-resolution.ts:26`, existing type changed) — variants `kind: "resolved" | "unreachable" | "daemon-error"` name concrete resolution outcomes; maps to **Docker object reference** resolution.
- `Allow` / `Deny` (`src/runtime-security/docker-access/request-policy/docker-policy-decision.ts:29,35`) — changed discriminant `decision: "allow" | "deny"` maps to the glossary term **Docker policy decision** (D1); new `isDeny` (`:48`) names its concrete type-guard effect.
- `DockerRoutePathMatch` (`src/runtime-security/docker-access/request-policy/docker-route-path.ts:31`) — discriminant `kind: "matched" | "malformed" | "unmatched"` names the match of a **Docker route policy** path.
- `ProxyFixture` / `ProxyReply` (`test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts:44,51`) — test-fixture types named after what they provide: the proxy test fixture and its parsed reply; no domain term coined, they hold **Docker daemon proxy** fixtures.
- `RequestOptions` / `DecideOptions` (`test/runtime-security/docker-access/request-policy/request-policy-test-support.ts:236,243`) — test-option types naming what they configure: a request and a decision call; test-only infrastructure names.
- `FakeDockerDaemon` (`test/runtime-security/docker-access/fake-docker-daemon.ts:30`, existing type changed) — gained fixture-control members named by concrete effects (`holdExecLookups`, `releaseExecLookups`, `closedHeldWaits`, `volumeListPaddingBytes`, `failLookup`); no new domain term coined.
- New exported functions follow the same rule: `isDeny` (**Docker policy decision**), `daemonLookupErrorReply` / `oversizedDaemonReplyReply` (concrete reply effects), `readBody` (renamed from `collectBody`, concrete effect), and the `proxy-test-support.ts` / `request-policy-test-support.ts` helpers (concrete fixture/test effects: `startFixture`, `send`, `rawRequest`, `openRawConnection`, `textUntil`, `withTimeout`, `requestPolicyFor`, `forwardedQuery`, and related helpers). No new glossary term was required; `docs/contexts/runtime-security/CONTEXT.md` is unchanged.
