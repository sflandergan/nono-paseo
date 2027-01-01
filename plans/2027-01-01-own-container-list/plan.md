# List only the agent's own containers Implementation Plan

**Goal:** `GET /containers/json` through the Docker daemon proxy returns exactly the agent's own
containers matching the client's query, each row whole as the daemon sent it.

**Approach:** First move the `GET /events` owner-label filter logic into its own module without
changing events behavior, then give the `container-list` route the same request filter plus an
own-rows-only reply, replacing the reduced rows. Finally prove the daemon-side `limit` behavior in
the Docker integration scenario and update the docs that describe reduced rows. No configuration,
saved-state, or migration change; rollback is reverting the change.

**File tree:**

```text
src/runtime-security/docker-access/request-policy/
├─ owner-label-filters.ts (new)
└─ route-policies/
   ├─ container-operation-route-policies.ts (modified)
   └─ daemon-route-policies.ts (modified)

test/integration/scenarios/
└─ docker-access.ts (modified)

test/runtime-security/docker-access/docker-daemon-proxy/
├─ docker-builder-proxy.test.ts (modified)
└─ http-request-relay.test.ts (modified)

test/runtime-security/docker-access/request-policy/
└─ container-operation-route-policies.test.ts (modified)

docs/adr/
└─ 0006-provision-docker-builder-on-container-list.md (modified)

docs/features/
├─ docker-access.md (modified)
└─ docker-builder.md (modified)

README.md (modified)
```

**Call flow:**

```text
GET /containers/json
├─► decideContainerList (new)
│   ├─► readOwnerLabelFilters (new)
│   ├─► filtersWithOwnerLabel (new)
│   └─▷ [Docker daemon] filtered container list
└─► filterContainerList (modified)

GET /events
└─► decideEvents (modified)
    ├─► readOwnerLabelFilters (new)
    ├─► filtersWithOwnerLabel (new)
    └─▷ [Docker daemon] filtered event stream
```

**Domain model:**

| Glossary term | Implemented by |
|---|---|
| Agent Docker object | Membership decided by `AgentDockerObjectsSnapshot.containers` via the existing `isAgentContainer` (`agent-docker-object-checks.ts`); the container-list reply filter and the owner label filter both defer to that host-side record. No new value objects. |
| Docker route policy | The `container-list` policy in `container-operation-route-policies.ts` gains a `decide` and a validating `filters` field policy; the `events` policy in `daemon-route-policies.ts` is rewired to the shared module (Task 01). |
| Docker request policy | Pipeline unchanged; malformed `filters` are refused through the existing `Deny` result with status `malformed`. |
| Docker policy decision | Unchanged type; the shared reader returns it for malformed filter values. |
| Docker builder | Provisioning on a container list is unchanged (ADR 0006 stands); the integration scenario relies on the first `docker ps -a` provisioning it. |
| Docker access | The per-agent Docker daemon proxy composition is unchanged; only the `container-list` route policy's request and reply change. |

Reused value objects: `AgentId` (the merge helper's input, as in today's events code). Introduced
value objects: none. This plan introduces no glossary term.

**Decisions beyond the spec:**

- Assumption: the shared module is `src/runtime-security/docker-access/request-policy/owner-label-filters.ts`, exporting `ownerLabelFilterFieldPolicy`, `readOwnerLabelFilters`, and `filtersWithOwnerLabel` — it is named for the job it does (building a client's filters limited by the owner label), per `docs/CODING_GUIDELINES.md`, and a helper used by two route policies gets its own module.
- Denial messages are built from the route name: `container-list filters must be a JSON object` and `container-list label filter must be a list or a map of labels`, status `malformed` — the spec requires messages to name their route, and the events messages keep their exact current wording by passing `"events"`.
- The `container-list` `filters` parameter gets the validating field policy (mirroring events) instead of `unrestricted`, and the route's `decide` rewrites the forwarded `filters` — review refuses malformed values before forwarding, and `decide` owns the rewrite.
- Assumption: `docs/features/docker-builder.md` also drops its "(and reduced listing rows carry `Created`)" parenthetical — the feature map states current behavior, so leaving it would contradict this change; the spec's doc list does not mention it.
- The README replacement reads "shown only in that agent's container listings" — the spec states the meaning but not the words.
- The integration helper starts its own listed container after a first `docker ps -a` — that ordering keeps the provisioned Docker builder older than the listed container, so `docker ps -n 1` deterministically names the listed container.

**Global constraints:**

- Work on branch `fix/63-own-container-list`; reuse its existing PR (`git-publish` only ensures one exists).
- TDD for behavior changes, at the lowest layer that observes the behavior (`docs/TESTING.md`).
- Test names state the triggering situation and expected outcome in domain terms, with no code identifiers, internal working terms, or change history (`docs/TESTING.md`).
- `docs/CODING_GUIDELINES.md`: header comment stating each touched file's purpose, never mutate an argument, and a helper used by two modules lives in its own module.
- Behavior for `GET /events`, the network list, the volume list, and every other route is unchanged; daemon error replies pass through unchanged.
- No new ADR and no glossary term (spec).

**Docs used:** `plans/2027-01-01-own-container-list/spec.md` (approved spec, `ui-design: not-required`),
`docs/agents/planner.md`, `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`,
`docs/contexts/runtime-security/CONTEXT.md`, `docs/adr/index.md`,
`docs/adr/0006-provision-docker-builder-on-container-list.md`, `docs/features/index.md`,
`docs/features/docker-access.md`, `docs/features/docker-builder.md`, `docs/TESTING.md`,
`docs/CODING_GUIDELINES.md`. (`docs/LOGGING.md` is a stub; no logging changes are planned.)

**Verification baseline:** in order — `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`,
`pnpm build && pnpm test:integration` (the Docker integration suite; build first so it packs the
current `dist/`). An unavailable command or Docker is reported as failed with the exact command and
exit code, never as a skip (`docs/TESTING.md`).

**Tasks:**

| | Task | Objective | File |
|---|---|---|---|
| [ ] | 01 Extract the owner label filters module | Events filter logic moves to its own module; events behavior and messages unchanged | [tasks/01-extract-owner-label-filters.md](tasks/01-extract-owner-label-filters.md) |
| [ ] | 02 List only the agent's own containers | The container list forwards the owner label filter and replies with the agent's own rows whole | [tasks/02-list-only-own-containers.md](tasks/02-list-only-own-containers.md) |
| [ ] | 03 Prove the listing against a real daemon and update the docs | Docker integration proves the `limit` behavior; README, feature maps, and ADR 0006 state the own-only list | [tasks/03-prove-and-document-own-container-list.md](tasks/03-prove-and-document-own-container-list.md) |
