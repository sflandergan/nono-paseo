# Task 01: Extract the owner label filters module

**Objective:** The owner-label filter logic `GET /events` uses today lives in its own module,
shared-ready for the container list, with events behavior and denial messages unchanged.

**Depends on:** None

**Files:**
- Create: `src/runtime-security/docker-access/request-policy/owner-label-filters.ts` — reads a
  client's `filters` value, merges the owner label filter into it, and provides the `filters`
  field policy that refuses malformed values
- Modify: `src/runtime-security/docker-access/request-policy/route-policies/daemon-route-policies.ts`
  — the `events` route uses the shared module; `eventFilters`, `readEventFilters`,
  `eventFiltersLimitedToAgent`, and `labelMap` are removed from this file
**Declarations:**

```ts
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

`decideEvents` keeps its current signature and stays in `daemon-route-policies.ts`.

**Flow:**

```text
GET /events
└─► decideEvents(request, agent) → DockerPolicyDecision (modified)
    ├─► readOwnerLabelFilters(request.query.get("filters"), "events") → { filters } | Deny (new)
    ├─► filtersWithOwnerLabel(filters, agent.agentId) → Record<string, unknown> (new)
    └─▷ [Docker daemon] events with merged filters → event stream
```

1. `decideEvents`: a `Deny` from `readOwnerLabelFilters` is returned unchanged — messages
   `events filters must be a JSON object` and `events label filter must be a list or a map of
   labels`, status `malformed`. Otherwise it copies the reviewed query, sets `filters` to
   `JSON.stringify(filtersWithOwnerLabel(...))`, and allows the forward; `since` and `until` pass
   through untouched.
2. `readOwnerLabelFilters` again, through the `filters` field policy's `review`
   (`ownerLabelFilterFieldPolicy("events")`): the `events` route's `filters` parameter returns
   this reader's `Deny` or `null`, so malformed values are refused before `decide`, exactly as
   today.
3. `readOwnerLabelFilters`: `undefined`, `null`, and `""` read as `{}`. A non-string value, a
   strict-JSON parse failure (which includes a repeated key, via the existing `parseStrictJson`),
   or a parsed value that is not a JSON object denies with
   `<routeName> filters must be a JSON object`. A `label` entry that is neither absent, a list of
   strings, nor a JSON object denies with
   `<routeName> label filter must be a list or a map of labels`. A map-shaped `label` is accepted
   by its keys alone, whatever its values — today's behavior, preserved.

**Test scenarios:** (existing names in `daemon-route-policies.test.ts`, expectations unchanged)
- `[events] no filters forwards only the owner label filter`
- `[events] an empty filters value forwards only the owner label filter`
- `[events] a list label filter merges with the owner label`
- `[events] a map label filter merges with the owner label`
- `[events] since and until are forwarded with the owner label filter`
- `[events] filters that are not a JSON object are rejected with malformed status`
- `[events] an invalid label value is rejected with malformed status`
- `[events] non-JSON filters are rejected with malformed status`

**Constraints:**
- The forwarded events query is identical to today's for every existing test input: client filter
  entries are copied in order; the label map is rebuilt from the client's label keys with the owner
  label last; an existing `label` key keeps its position and a new one is appended. Key order in
  the forwarded JSON is observable, so preserve this construction.
- Never mutate the parsed client filters; build new objects (today's null-prototype copies or
  plain spreads — the worker's choice, same ordering).
- The new module opens with a header comment stating its purpose (`docs/CODING_GUIDELINES.md`) and
  exports only the three declared functions; remove only the imports this move makes unused in
  `daemon-route-policies.ts` (`isJsonObject` is still used by the `version` route).

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/request-policy/daemon-route-policies.test.ts` — all scenarios pass with no test edits

**Commit:** `refactor: share owner-label filter building between Docker routes`
