# Task 01: Add a dedicated `version=1` forwarding test

**Objective:** A test named for the behavior asserts that `POST /build?version=1` is allowed and the `version=1` parameter is forwarded unchanged (finding F1, PR #42 thread `4995045987`).

**Files:**
- Modify (test): `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts` — insert one new test immediately after `[image-build] listed parameters are forwarded` (currently lines 181-187), before `[image-build] parameters outside the listed set are rejected with forbidden status`.
- No source changes.

**Dependencies:** none. The route policy already admits `version` through `version: oneOf(["1"])` in `imageBuildParameters` (`src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`). The test file currently has 29 tests and already imports `assertAllowsForwarding` and `decide` (from `requestPolicyFor(imageRoutePolicies)`).

**Context:** `version=1` is currently asserted only inside the bundled test, `[image-build] listed parameters are forwarded`, which sends `dockerfile=Dockerfile&t=app&pull=1&version=1`. That test's name does not mention `version`, so a reviewer could not find the coverage. This task adds a dedicated test at the same layer (the Docker request policy pipeline). Leave the bundled test and the `version` denial tests unchanged. Test names state the triggering situation and expected behavior (`docs/TESTING.md`).

- [x] **Step 1: Add the test**

Insert after the closing `});` of `[image-build] listed parameters are forwarded`:

```ts
test("[image-build] version=1 alone is forwarded unchanged", () => {
  assertAllowsForwarding(decide({ method: "POST", path: "/build", query: "version=1" }), {
    path: "/v1.56/build",
    query: "version=1",
  });
});
```

- [x] **Step 2: Run the focused tests**

Run: `pnpm run format`
Then run: `node --test test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`
Expected: PASS, 30 tests, 0 fail. The new test passes on first run because the behavior already exists; this is a coverage-discoverability addition, so there is no failing-test stage.

- [x] **Step 3: Run the verification baseline**

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
```

Expected: all three exit 0. If a command cannot run, report it as unavailable with the exact command and exit code; never substitute another run.

- [x] **Step 4: Commit**

```bash
git add test/runtime-security/docker-access/request-policy/image-route-policies.test.ts
git commit -m "Add a dedicated version=1 build forwarding test so the legacy-builder coverage is easy to find (#35)"
```

Do not add `Co-Authored-By` lines (`AGENTS.md`). Do not publish; branch publication uses the `git-publish` skill.
