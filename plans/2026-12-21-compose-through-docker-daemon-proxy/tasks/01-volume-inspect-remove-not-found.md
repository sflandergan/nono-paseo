# Task 01 — Volume inspect/remove answer a missing volume as not found

## Objective

`GET /volumes/{name}` and `DELETE /volumes/{name}` for a volume that does not exist answer deny
not-found (404) `no such volume: <name>`, so `docker compose up` can create named volumes after
its inspect; the agent's own volume stays allowed and another owner's existing volume stays
forbidden (403, unchanged).

## Files

- Modify: `src/runtime-security/docker-access/request-policy/route-policies/volume-route-policies.ts`
- Modify test: `test/runtime-security/docker-access/request-policy/volume-route-policies.test.ts`

## Interfaces

- Consumes: `ResolvedDockerObjects.volumeExists(name: VolumeName): boolean`
  (`src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts:31`), already
  populated for path volume names: `dockerObjectReferencesInPath` adds the parsed `{volume}`
  path segment to `references.volumeNames` and the proxy resolves it with `GET /volumes/{name}`
  (404 → `false`). The route policy `decide` signature already receives `dockerObjects` as its
  third argument (`docker-route-policy.ts:76-80`); `decideVolumeOperation` currently ignores it.
- Produces: no new exported API. In this file, `volume-inspect` and `volume-remove` denials for
  a missing name change from forbidden `volume "<name>" does not belong to this agent` to
  not-found `no such volume: <name>`. This mirrors `firstUnknownReference`'s
  `no such container: <reference>` / `no such network: <reference>` messages.

- [ ] **Step 1: Write the failing tests**

In `test/runtime-security/docker-access/request-policy/volume-route-policies.test.ts`, replace
the existing test (lines 230-235):

```ts
test("[volume-inspect] a volume the daemon has never recorded is rejected with forbidden status", () => {
  assertDenies(decide({ path: "/volumes/missing-data" }), {
    status: "forbidden",
    reason: 'volume "missing-data" does not belong to this agent',
  });
});
```

with:

```ts
test("[volume-inspect] a volume that does not exist is answered not found", () => {
  assertDenies(decide({ path: "/volumes/missing-data" }), {
    status: "not-found",
    reason: "no such volume: missing-data",
  });
});
```

Immediately after the existing `[volume-remove] another agent's volume is rejected with
forbidden status` test (lines 245-250), add:

```ts
test("[volume-remove] a volume that does not exist is answered not found", () => {
  assertDenies(decide({ method: "DELETE", path: "/volumes/missing-data" }), {
    status: "not-found",
    reason: "no such volume: missing-data",
  });
});
```

The default `resolvedObjects()` in `request-policy-test-support.ts` already reports
`agent-data` and `other-data` as existing and every other name as absent, so the existing
own-volume and other-owner tests keep proving allow and forbidden unchanged.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/request-policy/volume-route-policies.test.ts`
Expected: FAIL — the two not-found tests see status `forbidden` with reason
`volume "missing-data" does not belong to this agent`.

- [ ] **Step 3: Write the minimal implementation**

In `volume-route-policies.ts`, add the `ResolvedDockerObjects` type import next to the existing
route-policy type imports:

```ts
import type { ResolvedDockerObjects } from "../resolved-docker-objects.ts";
```

Replace `decideVolumeOperation` (lines 95-102) with:

```ts
/**
 * Allows inspect and remove of the agent's volume only, by exact name. A name no volume has is
 * answered not-found, so Compose creates the named volume after its inspect; a volume another
 * agent owns stays forbidden.
 */
function decideVolumeOperation(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const name = parseVolumeName(volumeNameInPath(request));
  if (name !== null && !agent.volumes.has(name) && !dockerObjects.volumeExists(name)) {
    return deny(`no such volume: ${name}`, "not-found");
  }
  const denial = denyUnlessAgentVolume(volumeNameInPath(request), agent);
  return denial ?? allow(request.forward);
}
```

Notes: `deny`, `parseVolumeName`, and `denyUnlessAgentVolume` are already imported in this file.
An unparseable path name keeps today's forbidden answer through `denyUnlessAgentVolume`; do not
change `denyUnlessAgentVolume` itself (it is unit-tested in `agent-docker-object-checks.test.ts`).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test test/runtime-security/docker-access/request-policy/volume-route-policies.test.ts test/runtime-security/docker-access/request-policy/agent-docker-object-checks.test.ts`
Expected: PASS (all tests in both files).

Then run: `pnpm run format` and `pnpm run typecheck`
Expected: both succeed.

Run: `pnpm test`
Expected: PASS (full unit suite).

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/docker-access/request-policy/route-policies/volume-route-policies.ts test/runtime-security/docker-access/request-policy/volume-route-policies.test.ts
git commit -m "Answer a missing volume inspect and remove as not found (#40)"
```
