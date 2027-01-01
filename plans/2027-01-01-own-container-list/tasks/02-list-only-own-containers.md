# Task 02: List only the agent's own containers

**Objective:** `GET /containers/json` forwards the client's query narrowed by the owner label
filter and replies with only the agent's own containers, each row whole as the daemon sent it.

**Depends on:** Task 01 (`owner-label-filters`)

**Files:**
- Modify: `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts`
  — the `container-list` route gains the validating `filters` field policy and a `decide` that
  adds the owner label filter; `filterContainerList` keeps only the agent's own rows;
  `VISIBLE_FIELDS_OF_OTHER_CONTAINERS` and `visibleFieldsOf` are deleted
- Test: `test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts`
  — reduced-row scenarios are replaced by own-only reply scenarios and owner-filter request scenarios
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts` — the
  reduced-fields listing test now expects no other container's row
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts` —
  the failed-builder listing test now expects an own-only list

**Declarations:**

```ts
// new in container-operation-route-policies.ts
function decideContainerList(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
): DockerPolicyDecision;

// modified: keeps only rows that are the agent's own containers
function filterContainerList(daemonBody: unknown, agent: AgentDockerObjectsSnapshot): unknown;

// from Task 01
export function ownerLabelFilterFieldPolicy(routeName: string): DockerFieldPolicy;
export function readOwnerLabelFilters(
  value: unknown,
  routeName: string,
): { readonly filters: Readonly<Record<string, unknown>> } | Deny;
export function filtersWithOwnerLabel(
  filters: Readonly<Record<string, unknown>>,
  agentId: AgentId,
): Record<string, unknown>;
```

The `container-list` route policy sets `filters: ownerLabelFilterFieldPolicy("container-list")`
(replacing `unrestricted`), keeps `all`/`limit`/`size` as `unrestricted`, adds
`decide: decideContainerList`, and keeps `daemonResponse: { body: filterContainerList }`.

**Flow:**

```text
GET /containers/json
├─► decideContainerList(request, agent) → DockerPolicyDecision (new)
│   ├─► readOwnerLabelFilters(request.query.get("filters"), "container-list") → { filters } | Deny
│   ├─► filtersWithOwnerLabel(filters, agent.agentId) → Record<string, unknown>
│   └─▷ [Docker daemon] containers matching all filters, then limit → rows
└─► filterContainerList(daemonBody, agent) → unknown (modified)
```

1. `decideContainerList`: a `Deny` from the reader is returned unchanged — messages
   `container-list filters must be a JSON object` and
   `container-list label filter must be a list or a map of labels`, status `malformed`. Otherwise
   it copies the reviewed query, sets only `filters` to the merged JSON, and allows the forward.
   The filter is added before forwarding because the daemon applies `limit` before the proxy sees
   the reply (without it, `docker ps -n 1` is empty whenever another container is newest).
2. `readOwnerLabelFilters` again, through the `filters` field policy's `review`
   (`ownerLabelFilterFieldPolicy("container-list")`): malformed `filters` are refused before
   `decide`, as for events. Absent or empty `filters` read as `{}`; every other client filter
   passes through unchanged inside the merged map, and the daemon judges it.
3. `filterContainerList`: a non-array body passes through unchanged, so daemon error replies are
   untouched. An array keeps a row only when it is a JSON object whose `Id`
   `isAgentContainer` — the host-side record alone decides ownership, never the row's labels.
   Kept rows are returned exactly as the daemon sent them, in their original order; every other
   row, including non-object rows and rows carrying the agent's owner label but absent from the
   agent's Docker objects, is omitted.
**Test scenarios:**

In `container-operation-route-policies.test.ts`:
- `[container-list] the agent's own containers are returned whole and in order and other containers' rows are omitted`
- `[container-list] a reply entry that is not an object is omitted`
- `[container-list] a container carrying the agent's owner label but not among the agent's Docker objects is omitted`
- `[container-list] a non-array body is unchanged`
- `[container-list] no filters forwards only the owner label filter`
- `[container-list] an empty filters value forwards only the owner label filter`
- `[container-list] client filters without a label gain only the owner label filter`
- `[container-list] a list label filter merges with the owner label filter and keeps the client's other filters`
- `[container-list] a map label filter merges with the owner label filter and keeps the client's other filters`
- `[container-list] all, limit, and size are forwarded unchanged and filters gains the owner label filter`
- `[container-list] filters that are not a JSON object are refused as malformed`
- `[container-list] a label filter that is neither a list of strings nor a map is refused as malformed`

In `http-request-relay.test.ts`:
- `a container listing shows the agent's container in full and no other container`

In `docker-builder-proxy.test.ts`:
- `listing containers succeeds and shows no other container when the Docker builder cannot be created`

**Constraints:**
- Delete the reduced-row code entirely (`VISIBLE_FIELDS_OF_OTHER_CONTAINERS`, `visibleFieldsOf`);
  no compatibility shim. Before finishing, search `src/` and `test/` for remaining references to
  visible fields or reduced rows and update any the search finds.
- Ownership is decided only by `isAgentContainer` against the agent's Docker objects snapshot;
  never read a row's `Labels` to decide. The input array and its rows are not mutated.
- The existing workspace-mount listing test (agent's own container shown with its mounts) is
  unaffected and must keep passing.
- Docker builder provisioning on a container list (ADR 0006) is unchanged and stays in the proxy;
  this task does not touch it.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts` — all scenarios pass

**Commit:** `fix: show only the agent's own containers in the container list (#63)`
