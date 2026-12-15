# 09 — Prune duplicated proofs and split the proxy tests

**Objective:** Each behaviour is proven once at the lowest layer that observes it; the test that
checks test titles is gone; single-route test files carry no route prefix; network denials are
table-driven; the Docker daemon proxy tests are split by concern.

**Branch:** `feature/14-docker-access`.

**Findings:** F13, F14, F15 removals (low); operator decisions D2, D3. Threads 4937585198,
4937159632, 4937541583, 4937480876, 4937203284, 4937222576, 4937093564, 4937254585, 4937594521,
4937603373.

**Dependencies:** task 08. Test-only.

**Files:**
- modify: `test/runtime-security/docker-access/request-policy/*.test.ts` named below
- modify: `test/runtime-security/docker-access/agent-docker-objects-file.test.ts`
- split: `test/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.test.ts`
  into the files listed in Step 5, plus a shared fixture module
  `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts`

Find tests by title; line numbers below are from `03f2248` and may have moved.

## Steps

- [ ] **Step 1: Title meta-test (D2).** In `request-policy/docker-route-policies.test.ts`, delete
  `[registry] every route name prefixes at least two test titles`, its helpers
  (`testTitlePrefixCounts`, `increment`) and constants (`TEST_DIRECTORY`, `STATIC_TITLE_PREFIX`,
  `TABLE_DRIVEN_TITLE`, `TABLE_ROUTE_NAME`), unused imports, and the clause in the file header.
  `docs/TESTING.md` requires asserting observable results; this test asserted test source text.

- [ ] **Step 2: Prefixes (D2).** Remove the leading `[container-create] ` from every title in the
  files that cover only container create: `anonymous-volumes.test.ts`,
  `container-create-policy.test.ts`, `network-mode-fields.test.ts`. Files covering several routes
  keep their `[route-name]` prefixes.

- [ ] **Step 3: One query-parameter proof (D3).** Remove every per-route "an unknown/unlisted
  query parameter is denied …" test (19 after task 07; find with
  `grep -n "test(.*\(unknown\|unlisted\) \(query \)\?parameter\|a query parameter is denied" test/runtime-security/docker-access/request-policy/*.test.ts`),
  except the pipeline proof in `docker-request-policy.test.ts`. Replace them with one table-driven
  test in `docker-route-policies.test.ts`: "[registry] every route rejects a query parameter it
  does not list". For each policy in `dockerRoutePolicies`, build a request on its first method
  and a concrete path (replace `{container}` with the agent container name, `{network}` with the
  agent network, `{volume}` with the agent volume, `{exec}` with the agent exec ID, `{image...}`
  with `alpine`), add `nono-paseo-unknown=1`, run it through the shared `decide` with
  `resolvedObjects()`, and assert `{ status: "forbidden", reason: 'unknown parameter
  "nono-paseo-unknown" is not allowed' }`. Use `assertDenies` per route with the route name in
  the assertion message.

- [ ] **Step 4: Other duplicates (D3, F15).** Delete:
  - `container-create-policy.test.ts` "the registry composes the policy without an overlapping
    route" (`:159`; same assertion as `docker-route-policies.test.ts:18`);
  - `container-create-policy.test.ts` "a subpath of another volume is refused" (`:352`; the
    foreign-volume denial is proven at `:252` and `:398`);
  - `docker-daemon-proxy.test.ts` "a container name is looked up at request time, so a name now
    used by another container is refused" (`:241`; proven by
    `container-operation-route-policies.test.ts:208`);
  - `docker-daemon-proxy.test.ts` "[volume-create] a volume the daemon already has is refused and
    never created" (`:415`; proven by `volume-route-policies.test.ts:98,109`; "a refused container
    create never reaches the Docker daemon" already proves denials are not forwarded);
  - `agent-docker-objects-file.test.ts` "listing agents in a fresh Paseo home creates no
    directory" (`:113`) and "getting an agent's Docker objects in a fresh Paseo home creates no
    directory until a change" (`:123`) — operator request. Keep the file-mode assertions of `:123`
    by moving them into the existing test that first saves a change, if no other test asserts
    `0o600`/`0o700`; check with `grep -n "0o600\|0o700" test/runtime-security/docker-access/agent-docker-objects-file.test.ts`.

- [ ] **Step 5: Network tables (D3).** In `network-route-policies.test.ts`, merge into
  table-driven tests (one `for` loop per test, case label in each assertion message):
  - unknown-network not-found: inspect `GET /networks/missing-net` and remove
    `DELETE /networks/missing-net` (`:331`, `:648`) → "[network-inspect, network-remove] an
    unknown network is rejected with not-found status";
  - another agent's container on connect and disconnect (`:422`, `:589`);
  - a network the agent does not own on connect and disconnect (`:463`, `:603`);
  - forbidden networks by name for inspect and remove (`:317`, `:324`, `:641`);
  - network-create body denials with one body→reason pair each (`:207`, `:218`, `:225`, `:251`,
    `:262`).
  For a table that spans routes, the title prefix lists every route it covers, e.g.
  `[network-connect, network-disconnect]`.

- [ ] **Step 6: Split the proxy tests (D3, thread 4937159632).** Move shared fixtures
  (`ProxyFixture`, `ProxyReply`, `temporaryDirectory`, `daemonClientFor`, `proxySocketPathIn`,
  `startFixture`, `send`, `parseReplyJson`, `anonymousVolumeNameFor`, `messageOf`,
  `createAgentContainer`, `rawRequest`, `openRawConnection`, `textUntil`, `withTimeout`, ID and
  header constants) to `proxy-test-support.ts` with a header comment. Split the tests by concern:
  - `http-request-relay.test.ts` — create/forward/deny, body limits, keep-alive, listing shaping,
    wait headers, streamed-reply teardown (task 02), oversized reply (task 03);
  - `upgrade-request-relay.test.ts` — exec/attach upgrades, early bytes, non-upgrade routes,
    resets, the task 01 test;
  - `agent-docker-object-changes.test.ts` — recording and forgetting objects (container create
    and removal, rejected create, unreadable/cut-off replies, volume create, exec after restart);
  - `daemon-version-and-reachability.test.ts` — advertised version, unversioned forwarding,
    unreachable daemon;
  - `docker-daemon-proxy.test.ts` — keeps only start/close lifecycle tests.
  Each file gets a one-sentence header comment. Use `git mv` for `docker-daemon-proxy.test.ts`
  only if it keeps most of its content; otherwise create the new files and edit the old one.

- [ ] **Step 7: Verify.** `pnpm test` passes; the count drops only by the tests removed in Steps
  1, 3, and 4 plus the merges in Step 5, plus one for the new table-driven test — record the
  before/after counts in the commit body. `pnpm run typecheck`, `pnpm run format`,
  `pnpm run format:check` exit 0. Every new or edited test file is under about 250 lines, or the
  commit body says why not.

- [ ] **Step 8: Commit** in two commits:
  ```bash
  git add test/runtime-security/docker-access
  git commit -m "test: prove each Docker request policy behaviour once" \
    -m "Per-route copies of the query-parameter check, proxy tests that repeated policy decisions, and a test that checked test titles obscured what each suite proves."
  # after Step 6:
  git commit -m "test: split the Docker daemon proxy tests by concern" \
    -m "One 760-line file mixed HTTP relay, upgrade relay, object recording, and daemon version tests."
  ```
