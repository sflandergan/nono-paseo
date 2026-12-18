# Task 01: Docker request policy for BuildKit clients

**Objective:** The Docker request policy accepts the `manifests` query parameter on image inspect, and the refusal of `/grpc` and `/session` points the agent at the `nono-paseo` builder.

**Dependencies:** none.

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/buildx-builder-name.ts`
- Modify: `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts` (the `image-inspect` entry)
- Modify: `src/runtime-security/docker-access/request-policy/docker-request-policy.ts` (`matchRouteIn`, last `return deny(...)`)
- Test: `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`
- Test: `test/runtime-security/docker-access/request-policy/docker-request-policy.test.ts`

**Interfaces:**
- Produces: `BUILDX_BUILDER_NAME = "nono-paseo"` (constant, `docker-builder/buildx-builder-name.ts`), used here and by task 07.

- [ ] **Step 1: Write the failing tests**

Append to `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`, directly after the `[image-inspect] a multi-segment image name is inspected` test:

```ts
test("an image inspect with the manifests parameter that docker compose sends is forwarded", () => {
  assertAllowsForwarding(decide({ path: "/images/alpine:3.20/json", query: "manifests=1" }), {
    path: "/v1.56/images/alpine%3A3.20/json",
    query: forwardedQuery("manifests=1"),
  });
});
```

Append to `test/runtime-security/docker-access/request-policy/docker-request-policy.test.ts`, after the `[pipeline] a path matched at another method is denied for sandboxed agents` test:

```ts
test("a buildx request for a session with the daemon's own BuildKit is refused with a message that names the nono-paseo builder", () => {
  assertDenies(decide({ method: "POST", path: "/v1.56/session" }, [fakePolicy()]), {
    status: "forbidden",
    reason:
      'POST /session is not allowed for sandboxed agents; BuildKit builds run in the agent\'s own Docker builder, so build with the "nono-paseo" builder (docker buildx build --builder nono-paseo)',
  });
});

test("a buildx gRPC request to the daemon's own BuildKit is refused with a message that names the nono-paseo builder", () => {
  assertDenies(decide({ method: "POST", path: "/grpc" }, [fakePolicy()]), {
    status: "forbidden",
    reason:
      'POST /grpc is not allowed for sandboxed agents; BuildKit builds run in the agent\'s own Docker builder, so build with the "nono-paseo" builder (docker buildx build --builder nono-paseo)',
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/request-policy/image-route-policies.test.ts test/runtime-security/docker-access/request-policy/docker-request-policy.test.ts`
Expected: FAIL — the `manifests` test with `unknown parameter "manifests" is not allowed`, and the two buildx tests with a reason that lacks the `; BuildKit builds run…` suffix.

- [ ] **Step 3: Implement**

Create `src/runtime-security/docker-access/docker-builder/buildx-builder-name.ts`:

```ts
/**
 * The name of the buildx builder definition that points an agent's buildx at its Docker builder.
 */

/** The buildx builder definition's name in every agent's buildx directory. */
export const BUILDX_BUILDER_NAME = "nono-paseo";
```

In `image-route-policies.ts`, change the `image-inspect` entry's `queryParameters: {}` to:

```ts
    queryParameters: { manifests: unrestricted },
```

In `docker-request-policy.ts` add the import

```ts
import { BUILDX_BUILDER_NAME } from "../docker-builder/buildx-builder-name.ts";
```

and replace the final `return deny(...)` of `matchRouteIn` with:

```ts
  const description = `${method} /${path.segments.join("/")} is not allowed for sandboxed agents`;
  return deny(isBuildKitTunnel(path.segments) ? `${description}; ${BUILDKIT_HINT}` : description, "forbidden");
```

Add, after `MAX_STRICT_JSON_BODY_BYTES`:

```ts
/** The daemon's own BuildKit is reached over these paths; they stay refused (ADR 0004). */
const BUILDKIT_TUNNEL_SEGMENTS: readonly string[] = ["grpc", "session"];

const BUILDKIT_HINT = `BuildKit builds run in the agent's own Docker builder, so build with the "${BUILDX_BUILDER_NAME}" builder (docker buildx build --builder ${BUILDX_BUILDER_NAME})`;
```

and a private helper next to the other helpers at the bottom of the file:

```ts
function isBuildKitTunnel(segments: readonly string[]): boolean {
  return segments.length === 1 && BUILDKIT_TUNNEL_SEGMENTS.includes(segments[0]);
}
```

Run `pnpm run format` so Prettier wraps the long `deny(...)` line.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test test/runtime-security/docker-access/request-policy/image-route-policies.test.ts test/runtime-security/docker-access/request-policy/docker-request-policy.test.ts && pnpm run typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 5: Commit**

```bash
pnpm run format
git add src/runtime-security/docker-access test/runtime-security/docker-access
git commit -m "Accept image-inspect manifests and point BuildKit refusals at the nono-paseo builder"
```
