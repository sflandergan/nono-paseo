# Task 01: Allow the image-list `manifests` parameter

**Objective:** `GET /images/json?manifests=1` — the request the Docker 29 CLI sends for `docker images` (issue #35) — is allowed by the Docker request policy and forwarded to the daemon with the parameter unchanged.

**Files:**
- Modify: `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts:93-102` (the `image-list` route's `queryParameters`)
- Modify (test): `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts:110-116` (the `[image-list] the listing parameters are forwarded` test)

**Interfaces:**
- Consumes: `unrestricted` (`DockerFieldPolicy` accepting any value) from `src/runtime-security/docker-access/request-policy/docker-field-policy-expressions.ts:16`, already imported at `image-route-policies.ts:2`; the existing test harness `requestPolicyFor`, `assertAllowsForwarding`, and `forwardedQuery` from `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts` (already imported by the test file).
- Produces: the `image-list` route policy admits the `manifests` query parameter unrestricted, beside `all`, `filters`, `shared-size`, and `digests`. No type or signature changes; later tasks see no new names.

**Context:** Today `docker images` fails inside a sandboxed agent with `nono-paseo: unknown parameter "manifests" is not allowed`, because the `image-list` route lists only `all`, `filters`, `shared-size`, and `digests` (`image-route-policies.ts:95-100`). The `image-inspect` route already admits `manifests` unrestricted (`image-route-policies.ts:104-107`, added for the parameter `docker compose` sends); this task mirrors that on the listing route. `manifests` is a display flag on a listing the agent may already request: it names no Docker object and cannot reach host resources, which is the stated criterion for `unrestricted`. The daemon rejects unparseable boolean spellings itself, as it already does for the sibling parameters. Case-variant names (e.g. `Manifests`) stay unknown and denied — do not touch the case handling.

- [ ] **Step 1: Write the failing test**

Extend the existing listing-forwarding test so its query includes `manifests=1`; the test already asserts the forwarded query equals `forwardedQuery(query)`, so the new parameter reaching the forwarded query is asserted by the same assertion:

```ts
test("[image-list] the listing parameters are forwarded", () => {
  const query = "all=1&filters=dangling&shared-size=1&digests=1&manifests=1";
  assertAllowsForwarding(decide({ path: "/images/json", query }), {
    path: "/v1.56/images/json",
    query: forwardedQuery(query),
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`
Expected: FAIL — 26 pass, 1 fail. The `[image-list] the listing parameters are forwarded` test fails because the decision is a denial (`forbidden`, `unknown parameter "manifests" is not allowed`) instead of an allow.

- [ ] **Step 3: Write minimal implementation**

Add `manifests: unrestricted` as the last entry of the `image-list` route's `queryParameters` in `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`. The route becomes:

```ts
  {
    route: { name: "image-list", methods: ["GET"], path: "/images/json" },
    queryParameters: {
      all: unrestricted,
      filters: unrestricted,
      "shared-size": unrestricted,
      digests: unrestricted,
      manifests: unrestricted,
    },
    requestBody: { kind: "none" },
  },
```

`unrestricted` is already imported; change nothing else in the file.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm run format`
Then run: `node --test test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`
Expected: PASS — 27 tests pass, 0 fail.

Then run: `pnpm run typecheck && pnpm run format:check`
Expected: both exit 0 with no errors.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts test/runtime-security/docker-access/request-policy/image-route-policies.test.ts
git commit -m "Allow manifests on image listing so docker images succeeds in sandboxed agents (#35)"
```
