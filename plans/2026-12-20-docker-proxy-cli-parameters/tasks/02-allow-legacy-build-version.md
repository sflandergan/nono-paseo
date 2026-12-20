# Task 02: Allow only the legacy-builder `version` on image builds

**Objective:** `POST /build` admits the legacy-builder parameter `version=1` (sent by the classic-builder client for `docker build` when buildx is not visible or `DOCKER_BUILDKIT=0`, issue #35) and forwards it unchanged, while every other `version` value — including `2` and the empty string — is denied `forbidden` with the reason `version must be one of "1"`, and the daemon BuildKit session parameters stay denied as unknown.

**Files:**
- Modify: `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts:2` (import) and `:56-79` (`imageBuildParameters`)
- Modify (test): `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts:181-206` (the `[image-build]` forwarding and unknown-parameter tests), plus two new denial tests inserted after the unknown-parameter test (currently ending at line 206)

**Interfaces:**
- Consumes: Task 01's committed state of both files (`manifests` admitted on `image-list`; listing test expecting 27 passing tests); `oneOf(allowed: readonly string[]): DockerFieldPolicy` from `src/runtime-security/docker-access/request-policy/docker-field-policy-expressions.ts:33-41`, which denies any present non-matching value with `${field} must be one of ${expected}` where `expected` quotes each allowed entry — so `oneOf(["1"])` yields exactly `version must be one of "1"`; the repeated-value review in `reviewQueryFields` (`src/runtime-security/docker-access/request-policy/request-fields.ts:107-112`), which reviews each repeated query value separately, so `version=1&version=2` is denied on the second value with no extra code.
- Produces: the `image-build` route policy admits `version` only for the exact string `"1"`; an absent `version` behaves exactly as before (no parameter forwarded). No type or signature changes.

**Context:** Today the legacy-builder `docker build` fallback fails with `nono-paseo: unknown parameter "version" is not allowed`, because `imageBuildParameters` (`image-route-policies.ts:56-79`) does not list `version`. Admitting only `"1"` keeps the daemon's own BuildKit refused: `version=2` would reopen the daemon `/grpc` and `/session` path that ADR 0004 refuses, sending BuildKit builds to the agent's Docker builder instead. The existing unknown-parameter test at `image-route-policies.test.ts:189-206` currently lists `version: "2"` among the parameters denied as unknown; after this change `version=2` is denied for a different reason (the `oneOf` reason), so that entry leaves the unknown-parameter list while `remote`, `session`, `outputs`, and `cgroupparent` stay denied as unknown. Do not change the proxy relay, version negotiation, or any other route.

- [ ] **Step 1: Write the failing tests**

First, include `version=1` in the existing build-forwarding test so forwarding of the admitted value is asserted (`image-route-policies.test.ts:181-187`):

```ts
test("[image-build] listed parameters are forwarded", () => {
  const query = "dockerfile=Dockerfile&t=app&pull=1&version=1";
  assertAllowsForwarding(decide({ method: "POST", path: "/build", query }), {
    path: "/v1.56/build",
    query: forwardedQuery(query),
  });
});
```

Second, remove the `version` entry from the unknown-parameter test's parameter record (`image-route-policies.test.ts:190-196`), leaving `remote`, `session`, `outputs`, and `cgroupparent` denied as unknown:

```ts
  const parameters: Readonly<Record<string, string>> = {
    remote: "https://example.invalid/c.tar",
    session: "abc",
    outputs: "type=local,dest=/out",
    cgroupparent: "/",
  };
```

Third, insert two new denial tests immediately after that unknown-parameter test (after its closing `});` at line 206, before the `[image-build] the daemon-default and shared network modes are forwarded` test):

```ts
test("[image-build] a version other than 1 is denied with forbidden status", () => {
  for (const query of ["version=2", "version="]) {
    assertDenies(decide({ method: "POST", path: "/build", query }), {
      status: "forbidden",
      reason: 'version must be one of "1"',
    });
  }
});

test("[image-build] version=1 followed by version=2 is denied with forbidden status", () => {
  assertDenies(decide({ method: "POST", path: "/build", query: "version=1&version=2" }), {
    status: "forbidden",
    reason: 'version must be one of "1"',
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`
Expected: FAIL — 26 pass, 3 fail (29 tests total). The forwarding test and both new denial tests fail because `version` is still denied as `unknown parameter "version" is not allowed` instead of being forwarded (`version=1`) or denied with the `oneOf` reason. The unknown-parameter test now passes at this stage (its remaining entries are still unknown); that is expected — it guards the entries that must stay denied after the implementation.

- [ ] **Step 3: Write minimal implementation**

In `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`, add `oneOf` to the existing import from `docker-field-policy-expressions.ts` (line 2):

```ts
import { oneOf, text, unrestricted } from "../docker-field-policy-expressions.ts";
```

Then add `version: oneOf(["1"])` as the last entry of `imageBuildParameters`, after `networkmode` (lines 56-79 become, in their tail):

```ts
  target: unrestricted,
  networkmode: imageBuildNetworkMode,
  version: oneOf(["1"]),
};
```

Change nothing else in the file.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm run format`
Then run: `node --test test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`
Expected: PASS — 29 tests pass, 0 fail.

Then run the full verification baseline:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
```

Expected: all three exit 0; `pnpm test` passes the whole unit suite, including every pre-existing Docker request policy test outside this file.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts test/runtime-security/docker-access/request-policy/image-route-policies.test.ts
git commit -m "Allow only the legacy builder version on image builds so docker build succeeds in sandboxed agents (#35)"
```

- [ ] **Step 6: Live validation in a fresh sandboxed agent (no commit)**

After the plugin is reloaded or restarted with the new code and a fresh agent is opened (already-running proxies keep the previous policy until then), run inside that fresh sandboxed agent, whose `DOCKER_HOST` points at its Docker daemon proxy unix socket:

```bash
mkdir -p -m 700 "${TMPDIR:-/tmp}/nono-paseo/probe-build"
printf 'FROM scratch\n' > "${TMPDIR:-/tmp}/nono-paseo/probe-build/Dockerfile"
docker images
DOCKER_BUILDKIT=0 docker build -t nono-paseo-probe "${TMPDIR:-/tmp}/nono-paseo/probe-build"
```

Expected: `docker images` exits 0 and lists images (previously `unknown parameter "manifests" is not allowed`); the build exits 0 and the `nono-paseo-probe` image is created through the legacy builder (previously `unknown parameter "version" is not allowed`).

Then confirm the refusal directly against the proxy socket, with no daemon contact:

```bash
curl -sS -w '\n%{http_code}\n' --unix-socket "${DOCKER_HOST#unix://}" -X POST "http://localhost/build?version=2"
rm -rf "${TMPDIR:-/tmp}/nono-paseo/probe-build"
```

Expected: the existing denial path — HTTP 403 with the reason `version must be one of "1"` in the reply body, and no daemon contact. Clean up the probe directory shown above after use.

If the reload or a fresh sandboxed agent is unavailable in the execution environment, report live validation as unavailable with the exact blocker and the commands not run (per `docs/TESTING.md`: an unavailable check is reported, never skipped or claimed as passed). Do not let an unavailable live check block the Step 5 commit, and do not claim it passed.
