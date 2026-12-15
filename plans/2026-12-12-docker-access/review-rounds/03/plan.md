# Review round 03 — Docker daemon proxy fixes, structure, and documentation

## Review context

- **Reviewed:** PR #22 (`feature/14-docker-access`), base `5b1d13a` (merge-base with
  `origin/main` at `86783fa`), head `fc97e11`, clean working tree (no uncommitted changes). Whole
  PR, with focus on `3779d80..fc97e11` (round 02).
- **Feedback:** 41 unresolved inline threads on PR #22, read 2026-12-15. Each is mapped below.
- **Authorities:** `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`,
  `docs/contexts/runtime-security/CONTEXT.md`, ADR 0003, round 02 `plan.md`. The branch is one
  commit behind `origin/main`: `86783fa` (#25) rewrites "Domain language and structure" in
  `docs/CODING_GUIDELINES.md` (value objects instead of plain-string identifiers; names such as
  `state` and `handling` are banned). Task 01 merges it, so every later task follows the merged
  guidelines.
- **Operator decisions:**
  - D1: a corrupt agent Docker objects file keeps its current behaviour (warn, treat as empty).
    F4 and thread 4906540244 are not fixed.
  - D2: requests at an API version newer than the reviewed 1.56 stay refused; thread 4921271605 is
    rejected (the proxy already advertises at most 1.56 on `/_ping` and `/version`, so negotiating
    clients stay at or below it).
  - D3: `MatchedRoute` becomes `DockerRouteMatch`.
  - D4: `docker-path.ts` becomes `docker-api-path.ts` and `docker-route-path.ts`;
    `DockerObjectInPath` becomes `TargetDockerObject`, added to the glossary.
  - D5: the glossary gains **Supported provider**; code and docs drop "covered".
  - D6: `VolumeOptions.Subpath` is allowed on the agent's own volumes. Research: moby
    `daemon/volume/safepath/join_linux.go` opens the subpath with `openat2` and
    `RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS`, then bind-mounts the opened file descriptor, so a
    symlink or a later swap cannot leave the volume; no advisory was found. Docker 26.0+.
  - D7: the objects-file cache is named `cachedAgentDockerObjects`, not `cachedAgentStates`
    (#25 bans `state`).
  - D8: this round merges `origin/main` first, includes the documentation threads and the
    hardening items O1–O3, and lives in `review-rounds/03/`.

## Approved findings

| ID | Severity | Finding | Feedback |
|---|---|---|---|
| F1 | high | Any request with an `Upgrade` header goes through `handleUpgrade`, which never checks that the route is an upgrade route; `pipeUpgrade` relays a non-101 reply raw, so reply shaping (listing filters, version cap) and object recording are skipped. `GET /containers/json` with `Upgrade: tcp` returns every container's full row (`docker-daemon-proxy.ts:121-126, 411-449, 483-488`) | — |
| F2 | medium | Volume create accepts another agent's predictable anonymous volume name (`nono-paseo-<key>-anon-<n>`); the victim's next anonymous volume mounts the squatter's volume (`volume-route-policies.ts:29-35`) | — |
| F3 | medium | After a 2xx reply on a route with `changes`, an unreadable body (over 32 MiB, dropped connection) or a non-JSON body records nothing, so the created object is never cleaned up (`docker-daemon-proxy.ts:306-309`, `container-create-policy.ts:36-48`) | — |
| F5 | medium (plausible) | Upgraded client and daemon sockets have no `error` listener; `close` listeners are attached only after the daemon answers (`docker-daemon-proxy.ts:458-491`) | — |
| F6 | low | A rejected objects-file load is cached forever (`agent-docker-objects-file.ts:44-53`); daemon-unreachable reasons are dropped (`docker-object-resolution.ts:48-66` → `docker-daemon-proxy.ts:532`); `listAgentIds` hides read errors (`:93`) | — |
| F7 | low | `loadsInProgress` is a permanent cache; `load` gets or creates; `readState` and `listAgentIds` create the directory | 4906519781, 4906530097, 4906537490, 4906542418 |
| F8 | low | `docker-access.ts` (346 lines) mixes four concerns; `dockerSocketPathForAgent(paseoHome: string, agentId: string)`; `filesFor` ignores later homes; `proxies` names a registry | 4921389680, 4921410694, 4921414344, 4921432676 |
| F9 | low | `docker-daemon-proxy.ts` (594 lines) mixes concerns; `decideIncoming`; `ProxyRefusal`/`refusal` mixes "refusal" with the glossary's "deny"; `handleRequest` inlines every path | 4921496535, 4921507952, 4921520918, 4921530820 |
| F10 | low | `docker-path.ts` mixes path parsing and template overlap; `DockerObjectInPath`; `{ outcome: "denial"; denial }` | 4921174121, 4921179310, 4921185720, 4921206861 |
| F11 | low | Pipeline names: `parsed`, `resolved`, `splitDockerPath`; `MatchedRoute` (D3) | 4921234787, 4921239290, 4921250392, 4920966798 |
| F12 | low | `withNames(names)` guards a count mismatch the proxy can never produce | 4920880054 |
| F13 | low | `docker-field-policies.ts` mixes combinators and the three walks; jargon header; 260 lines | 4921119557 |
| F14 | low | "Covered" is not a glossary term (`covered-provider.ts`, `isCoveredOpening`, docs) | 4921583488, 4921566229, 4906425330 |
| F15 | low | `resolvePaseoHomeDirectory` lives in `opencode-runtime-directory.ts`; Docker access imports it from profile application | 4921578788 |
| F16 | low | Copied helpers: `isAgentContainer` (container-operation, network route policies), `containerReferenceInPath` (container-operation, exec route policies) | — |
| F17 | low | Missing purpose headers, section-order breaks, bodies over 40 lines, `docker-request-policy.ts` 317 lines without a split-or-justify note | — |
| F18 | low | Deny tests that assert only the reason or only the status; a test title that promises a password check it never makes; the anonymous-volume order proved twice | — |
| F19 | low | Documentation: ten deferred docs threads, three new guideline threads, the feature map names deleted files | 4906390624, 4906405752, 4906411804, 4906416167, 4906418158, 4906425330, 4906430796, 4906434342, 4906438709, 4906443080, 4920566862, 4920572633, 4920664012 |
| D6 | — | `VolumeOptions.Subpath` is refused although Docker resolves it safely; allow it on the agent's own volumes | 4921006685 |
| O1 | hardening | `TmpfsOptions.Options` and `HostConfig.Tmpfs` are unrestricted; accept only listed tmpfs options | — |
| O2 | hardening | The proxy copies the client's `Content-Type` onto a body it re-serialised as JSON | — |
| O3 | hardening | The anonymous volume counter is saved only with the next object change | — |

## Fix strategy

Merge `origin/main` first. Fix behaviour next (tasks 02–06), each test-first, while the files
are still in their current shape, so security fixes stay small and reviewable. Then restructure
(tasks 07–12), which must not change behaviour: the full unit suite stays green after each.
Tests and documentation follow, and the round ends with the full gate and the changed-code audit
recorded in task 15.

Rules every task follows: `docs/CODING_GUIDELINES.md` as merged in task 01 (file organisation,
value objects, one concern per file, no argument mutation); `docs/TESTING.md` (TDD for behaviour,
lowest layer); denial statuses `forbidden` (403), `malformed` (400), `not-found` (404); deny tests
assert status and reason, allow tests assert the forwarded path, query, and body; test titles in
`test/runtime-security/docker-access/request-policy/` start with `[route-name]`. Commits are
imperative, explain why, and carry no `Co-Authored-By` line. Run `pnpm run format` before each
commit.

## Tasks

| # | Task | Objective | Primary files | Verification | Link |
|---|---|---|---|---|---|
| 01 | Merge origin/main | The branch includes #25's guidelines | `docs/CODING_GUIDELINES.md`, `docs/agents/*` | none (docs) | [tasks/01-merge-origin-main.md](tasks/01-merge-origin-main.md) |
| 02 | Upgrade routes and upgraded sockets | Only attach and exec start can upgrade; upgraded sockets close and fail safely; JSON bodies go out as JSON | `docker-route-policy.ts`, route policies, `docker-daemon-proxy.ts`, `fake-docker-daemon.ts` | typecheck, test | [tasks/02-upgrade-routes-and-sockets.md](tasks/02-upgrade-routes-and-sockets.md) |
| 03 | Reserved anonymous volume names | Volume create refuses the reserved prefix; the counter is saved on reservation | `volume-route-policies.ts`, `agent-docker-objects.ts` | typecheck, test | [tasks/03-reserved-anonymous-volume-names.md](tasks/03-reserved-anonymous-volume-names.md) |
| 04 | Unrecorded object changes and failure reasons | A 2xx reply that cannot be read still records what it can and logs the rest; failure reasons are logged; a failed load is retried | `docker-daemon-proxy.ts`, `container-create-policy.ts`, `docker-object-resolution.ts`, `agent-docker-objects-file.ts` | typecheck, test | [tasks/04-unrecorded-changes-and-failure-reasons.md](tasks/04-unrecorded-changes-and-failure-reasons.md) |
| 05 | Container create mounts | Subpath on own volumes; listed tmpfs options only; `reserveName` callback | `mount-fields.ts`, `host-config-fields.ts`, `anonymous-volumes.ts`, `docker-policy-decision.ts` | typecheck, test | [tasks/05-container-create-mounts.md](tasks/05-container-create-mounts.md) |
| 06 | Agent Docker objects file | Accurate names; reads never write | `agent-docker-objects-file.ts` | typecheck, test | [tasks/06-agent-docker-objects-file.md](tasks/06-agent-docker-objects-file.md) |
| 07 | Paseo home and Docker access split | `paseo-home.ts`; `docker-access.ts` split by concern with value-object signatures | `docker-access*.ts`, `opencode-runtime-directory.ts` | typecheck, test | [tasks/07-paseo-home-and-docker-access-split.md](tasks/07-paseo-home-and-docker-access-split.md) |
| 08 | Docker daemon proxy split | The proxy split by concern with clear names | `docker-daemon-proxy*.ts` | typecheck, test | [tasks/08-docker-daemon-proxy-split.md](tasks/08-docker-daemon-proxy-split.md) |
| 09 | Docker API path and route path | `docker-path.ts` replaced; target Docker object; pipeline names | `request-policy/*` | typecheck, test | [tasks/09-docker-api-path-and-route-path.md](tasks/09-docker-api-path-and-route-path.md) |
| 10 | Field policies and shared helpers | Combinators and walks in separate files; copied helpers in one leaf | `docker-field-policies.ts`, route policies | typecheck, test | [tasks/10-field-policies-and-shared-helpers.md](tasks/10-field-policies-and-shared-helpers.md) |
| 11 | Supported provider | Glossary term and code names | `covered-provider.ts`, `apply-profile.ts`, `index.server.ts`, glossary | typecheck, test | [tasks/11-supported-provider.md](tasks/11-supported-provider.md) |
| 12 | File organisation | Headers, order, long bodies, long files | changed `src/**/*.ts` | typecheck, test | [tasks/12-file-organisation.md](tasks/12-file-organisation.md) |
| 13 | Test assertions | Deny and title fixes; one proof per behaviour | request-policy tests, proxy test | test | [tasks/13-test-assertions.md](tasks/13-test-assertions.md) |
| 14 | Documentation | Docs threads, guideline threads, stale feature map | `docs/**` | none (docs) | [tasks/14-documentation.md](tasks/14-documentation.md) |
| 15 | Full gate | Every gate command passes, exit codes recorded | — | full gate | [tasks/15-full-gate.md](tasks/15-full-gate.md) |

## Finding and feedback mapping

| Item | Resolution |
|---|---|
| F1, F5, O2 | Task 02 |
| F2, O3 | Task 03 |
| F3, F6 | Task 04 |
| D6 (4921006685), O1, F12 (4920880054) | Task 05 |
| F7 (4906519781, 4906530097, 4906537490, 4906542418) | Task 06 |
| F8 (4921389680, 4921410694, 4921414344, 4921432676), F15 (4921578788) | Task 07 |
| F9 (4921496535, 4921507952, 4921520918, 4921530820) | Task 08 |
| F10 (4921174121, 4921179310, 4921185720, 4921206861), F11 (4921234787, 4921239290, 4921250392, 4920966798) | Task 09 |
| F13 (4921119557), F16 | Task 10 |
| F14 (4921583488, 4921566229) | Task 11 (code, glossary); task 14 (docs, 4906425330) |
| F17 | Task 12; audit recorded in task 15 |
| F18 | Task 13 |
| F19 (13 docs threads) | Task 14 |
| #25 guidelines | Task 01 |
| F4, 4906540244 | Not fixed (D1, operator decision): a corrupt file keeps today's behaviour |
| 4921271605 | Rejected (D2): newer API versions stay refused; negotiating clients already stay at or below 1.56 |
| Spec-accepted scope | Unchanged: the default bridge network is shared, image operations have no ownership check, `PortBindings` publish host ports |

## Unverified and risks

- F5 assumes Node removes its own `error` handlers from upgraded sockets; the fix is harmless if
  it does not.
- D6 relies on moby's `safepath`; its fallback on Linux kernels older than 5.6
  (`kubernetesSafeOpen`) was not read.
- O1's tmpfs option list is from the Docker documentation as remembered; task 05 confirms it with
  the Docker CLI capture before narrowing.
- Old API versions (below 1.56) forwarded at the client's version are not checked field by field.

## Verification baseline

Per `docs/TESTING.md`: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
`pnpm test:integration`. Tasks 02–13 run typecheck, test, and format:check; task 15 runs the
full gate and records every exit code in `tasks/15-full-gate.md`. Tasks 01 and 14 are
documentation-only.
