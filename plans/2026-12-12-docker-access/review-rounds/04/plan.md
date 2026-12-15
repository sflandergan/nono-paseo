# Review round 04 — upgrade and stream lifetimes, naming, and test structure

## Review context

- **Reviewed:** PR #22 (`feature/14-docker-access`), base `86783fa` (merge-base with
  `origin/main`), head `03f2248`, clean working tree (no uncommitted changes). Whole PR, with focus
  on round 03 (`32d226c..03f2248`). Local `main` (`bef1578`) is behind `origin/main`; the base is
  `origin/main`.
- **Feedback:** 57 unresolved inline threads on PR #22, read 2026-12-15, no conversation comments.
  Each is mapped below.
- **Verification on record:** round 03 task 15 records the full gate passing on `849e99b`; the
  only later commit (`03f2248`) is documentation-only.
- **Authorities:** `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`,
  `docs/contexts/runtime-security/CONTEXT.md`, ADR 0003, round 03 `plan.md`.
- **Operator decisions:**
  - D1: `Allow`/`Deny` carry `decision: "allow" | "deny"` instead of `outcome`; an exported
    `isDeny` type guard replaces every `"outcome" in x` check; the route path match uses
    `kind: "matched" | "malformed" | "unmatched"`; proxy locals get role names.
  - D2: the test that regex-scans test titles for `[route-name]` prefixes is deleted. Files that
    cover one route drop the prefix; files that cover several routes keep it. This supersedes
    round 03's "every request-policy test title starts with `[route-name]`" rule.
  - D3: duplicated proofs are pruned (one table-driven query-parameter test replaces the per-route
    copies; proxy tests that only repeat a policy decision go), network denials become
    table-driven, and the proxy test file is split by concern.
  - D4: the README "Rollback" paragraph stays, under a "Removing the plugin" heading with a
    one-line reason.
  - D5: "unreviewed" becomes "unknown" for fields and query parameters the policy does not list —
    in test titles, runtime denial messages, code identifiers, and docs. The glossary term
    **Reviewed Docker API version** and `REVIEWED_DOCKER_API_VERSION` stay.
  - D6: the three items first reported as optional improvements join this round as F18–F20. A
    daemon error on the proxy's own object lookup is relayed to the client with the daemon's
    status and message (not mapped to 502).

## Approved findings

| ID | Severity | Finding | Feedback |
|---|---|---|---|
| F1 | high (plausible) | An upgrade's client socket has no `error`/`close` listener while the proxy reads the body and judges the request (`upgrade-request-relay.ts:45-49`; listeners only at `:151-155`). A client reset then can be an uncaught exception in the Paseo daemon process; a client close leaves the daemon exec/attach stream open | — |
| F2 | medium | Piped (streamed) replies are not torn down when the client disconnects (`http-request-relay.ts:136-141`, `:116`); aborted `docker events`, `logs -f`, `wait` keep the daemon connection open | — |
| F3 | low | `outcome` names three things and `"outcome" in x` is used as the denial test (`docker-request-decision.ts:58`, `http-request-relay.ts:41`, `upgrade-request-relay.ts:41`, `docker-request-policy.ts:134`, `daemon-route-policies.ts:18,70`, `docker-route-path.ts:33-38`, test helpers) | 4935541418, 4937350041, 4937372357 |
| F4 | low | `ParsedDockerRequest` / `parsed` name a processing step, not the Docker request | 4935551904 |
| F5 | low | `docker-route-path.ts`: `template`, `left`/`right`, `*Star`, `parseObjectPlaceholder` returning an unnamed `{ reason }`, `starTemplateOverlapsFixed`, `twoStarTemplatesOverlap`; "template" in test titles | 4936229648, 4936244159, 4936253842, 4936258160, 4936267767, 4936285728, 4936294958, 4936297578, 4937460363 |
| F6 | low | `agentDockerObjectsFilesOnce` / `filesOnce` expose how a promise is cached | 4936402916, 4936429648, 4936438068, 4936470815 |
| F7 | low | `recordReplyChanges`, single-purpose `warnReplyNotRecorded`, `collectBody` | 4935586359, 4935598816, 4936490876 |
| F8 | low | The newer-API-version refusal has no comment that clients negotiate down | 4935699435 |
| F9 | low | `docker-field-policy-combinators.ts` is jargon | 4936159271 |
| F10 | low | README mentions `docker cp` only in the "Refused" bullet although copying into and out of the agent's containers works | 4935915801 |
| F11 | low | README "Rollback" paragraph has no clear purpose (D4) | 4935928285 |
| F12 | low | Request-policy test helpers (`decide`, `parse`, `routePolicy`, `responseContext`, `body`, `changes`, `forwardedQuery`, `RequestOptions`) are copied across up to seven files | 4937549810, 4937554613, 4937541583 |
| F13 | low | The same behaviour is proven twice (19 per-route query-parameter tests; proxy tests repeating policy tests; duplicate registry test); network tests repeat blocks; `docker-daemon-proxy.test.ts` (762 lines) mixes concerns (D3) | 4937585198, 4937159632, 4937541583 |
| F14 | low | `[registry] every route name prefixes at least two test titles` asserts test source text, and forces prefixes on single-route files (D2) | 4937480876, 4937203284, 4937222576 |
| F15 | low | Titles that promise what assertions do not check: upgrade body "checked" (only the allow path), "a name now used / now resolves" (no reuse in setup), "a subpath of another volume" (a foreign-volume duplicate); two directory tests the operator does not want | 4937175050, 4937093564, 4937286416, 4937254585, 4937594521, 4937603373 |
| F16 | low | Title wording: "denied forbidden/…" style, "reported", "breaks off", "older version", "reviewed/unreviewed", unclear intent; operator-suggested titles | 4937435593, 4937114591, 4937612113, 4937143228, 4937135846, 4937100542, 4937048460, 4937238525, 4937213647, 4937409403, 4937412933, 4937473354, 4937282279, 4937292530, 4937295437, 4937302741, 4937491530, 4937499639, 4937509105 |
| F17 | low | An oversized buffered daemon reply is answered as 502 "Docker daemon unreachable" (`http-request-relay.ts:111` → `failRequest:63`) | — |
| F18 | low | With the daemon down, daemon-independent denials (malformed body, unknown parameter or field) are answered 502 "unreachable", because the version lookup runs first (`docker-request-decision.ts:52-58`) | — |
| F19 | low | Any non-200 lookup answer means "absent" (`docker-object-resolution.ts:62-118`): a daemon fault reports an existing container as missing, or lets volume create claim an existing volume (D6) | — |
| F20 | low | `docs/features/docker-access.md:36` credits `agent-docker-objects.ts` with saving objects; `agent-docker-objects-file.ts` does that | — |

## Fix strategy

Proxy lifetime fixes first, each test-first, while names are unchanged (tasks 01–03). Then
renames and wording, which must not change behaviour except the D5 message text (tasks 04–07).
Then tests: shared helpers, pruning and the proxy test split, then titles and assertions (tasks
08–10). The two request-decision fixes follow, test-first, so their tests land in the split proxy
files and use the final names (tasks 11–12). Documentation (task 13) and the full gate with the
changed-code audit (task 14) close the round.

Rules every task follows: `docs/CODING_GUIDELINES.md` (file organisation, value objects, one
concern per file, header comment, callers above callees, no argument mutation);
`docs/TESTING.md` (TDD for behaviour, lowest layer, observable results, titles name the
situation and expected behaviour). Denial statuses stay `forbidden` (403), `malformed` (400),
`not-found` (404). Deny tests assert status and reason; allow tests assert the forwarded path,
query, and body. Test titles in request-policy files that cover several routes start with
`[route-name]`; files that cover one route have no prefix. Commits are imperative, explain why,
and carry no `Co-Authored-By` line. Run `pnpm run format` before each commit.

## Tasks

| # | Task | Objective | Primary files | Verification | Link |
|---|---|---|---|---|---|
| 01 | Upgrade socket from arrival | The client socket of an upgrade is guarded from the moment it arrives | `upgrade-request-relay.ts`, `docker-daemon-proxy.ts`, proxy test | typecheck, test, format:check | [tasks/01-upgrade-socket-from-arrival.md](tasks/01-upgrade-socket-from-arrival.md) |
| 02 | Streamed reply teardown | A client disconnect ends the daemon request and reply | `http-request-relay.ts`, `fake-docker-daemon.ts`, proxy test | typecheck, test, format:check | [tasks/02-streamed-reply-teardown.md](tasks/02-streamed-reply-teardown.md) |
| 03 | Oversized daemon reply | An oversized buffered reply is reported as oversized, not unreachable | `http-request-relay.ts`, `proxy-error-reply.ts`, proxy test | typecheck, test, format:check | [tasks/03-oversized-daemon-reply.md](tasks/03-oversized-daemon-reply.md) |
| 04 | Policy decision discriminant | `decision` + `isDeny`; route path match `kind`; `DockerRequest` | `docker-policy-decision.ts`, `docker-route-policy.ts`, `docker-route-path.ts`, callers, tests | typecheck, test, format:check | [tasks/04-policy-decision-discriminant.md](tasks/04-policy-decision-discriminant.md) |
| 05 | Route path naming | `docker-route-path.ts` reads in route-path terms | `docker-route-path.ts`, `docker-route-path.test.ts` | typecheck, test, format:check | [tasks/05-route-path-naming.md](tasks/05-route-path-naming.md) |
| 06 | Proxy naming and comments | Caching hidden; relay names; version comment; field-policy expressions | `docker-access*.ts`, `http-request-relay.ts`, `docker-daemon-client.ts`, `docker-request-policy.ts`, `docker-field-policy-combinators.ts` | typecheck, test, format:check | [tasks/06-proxy-naming-and-comments.md](tasks/06-proxy-naming-and-comments.md) |
| 07 | Unknown fields and parameters | "unreviewed" becomes "unknown" in code, messages, titles, docs | `docker-request-policy.ts`, `request-fields.ts`, tests, docs | typecheck, test, format:check | [tasks/07-unknown-fields-and-parameters.md](tasks/07-unknown-fields-and-parameters.md) |
| 08 | Shared request-policy test helpers | One copy of each pipeline test helper | `request-policy-test-support.ts`, request-policy tests | typecheck, test, format:check | [tasks/08-shared-request-policy-test-helpers.md](tasks/08-shared-request-policy-test-helpers.md) |
| 09 | Prune and split tests | One proof per behaviour; title meta-test gone; proxy tests split by concern | request-policy tests, proxy tests, objects-file test | typecheck, test, format:check | [tasks/09-prune-and-split-tests.md](tasks/09-prune-and-split-tests.md) |
| 10 | Test titles and assertions | Titles state situation and result; assertions prove the title | request-policy, proxy, objects-file tests | typecheck, test, format:check | [tasks/10-test-titles-and-assertions.md](tasks/10-test-titles-and-assertions.md) |
| 11 | Daemon-independent denials first | Invalid requests are refused before the daemon is contacted | `docker-request-decision.ts`, `docker-request-policy.ts`, tests | typecheck, test, format:check | [tasks/11-daemon-independent-denials-first.md](tasks/11-daemon-independent-denials-first.md) |
| 12 | Daemon lookup errors relayed | Only 404 means absent; other lookup errors reach the client as the daemon sent them | `docker-object-resolution.ts`, `docker-request-decision.ts`, `fake-docker-daemon.ts`, tests | typecheck, test, format:check | [tasks/12-daemon-lookup-errors-relayed.md](tasks/12-daemon-lookup-errors-relayed.md) |
| 13 | Documentation | README `docker cp` and plugin removal; feature map persistence | `README.md`, `docs/features/docker-access.md` | none (docs) | [tasks/13-documentation.md](tasks/13-documentation.md) |
| 14 | Full gate | Every gate command passes; audit recorded | — | full gate | [tasks/14-full-gate.md](tasks/14-full-gate.md) |

## Finding and feedback mapping

| Item | Resolution |
|---|---|
| F1 | Task 01 |
| F2 | Task 02 |
| F17 | Task 03 |
| F3 (4935541418, 4937350041, 4937372357), F4 (4935551904) | Task 04 |
| F5 (4936229648, 4936244159, 4936253842, 4936258160, 4936267767, 4936285728, 4936294958, 4936297578, 4937460363) | Task 05 |
| F6 (4936402916, 4936429648, 4936438068, 4936470815), F7 (4935586359, 4935598816, 4936490876), F8 (4935699435), F9 (4936159271) | Task 06 |
| D5 (4937491530, 4937509105, and the "unreviewed" part of 4937499639) | Task 07 |
| F12 (4937549810, 4937554613) | Task 08 |
| F13 (4937585198, 4937159632, 4937541583), F14 (4937480876, 4937203284, 4937222576), F15 removals (4937093564, 4937254585, 4937594521, 4937603373) | Task 09 |
| F15 retitles and assertions (4937175050, 4937286416), F16 (4937435593, 4937114591, 4937612113, 4937143228, 4937135846, 4937100542, 4937048460, 4937238525, 4937213647, 4937409403, 4937412933, 4937473354, 4937282279, 4937292530, 4937295437, 4937302741, 4937499639) | Task 10 |
| F18 | Task 11 |
| F19 (D6) | Task 12 |
| F10 (4935915801), F11 (4935928285), F20 | Task 13 |
| Gate and changed-code audit | Task 14 |

## Unverified and risks

- F1 assumes Node removes the HTTP server's socket `error` handler on upgrade; the fix is harmless
  if it does not. Task 01's test must fail before the fix for the crash path to count as proven;
  if it passes before the fix, record that and keep the fix for the close path.
- F2's leak is from code reading; task 02's test proves the daemon side closes.
- Task 09 removes the "reads never write" directory tests on operator request; that property is
  then untested.

## Verification baseline

Per `docs/TESTING.md`: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
`pnpm test:integration`. Tasks 01–12 run typecheck, test, and format:check; task 13 is
documentation-only; task 14 runs the full gate and records every exit code.
