# Task 01: Keep labels on other containers

**Objective:** Other containers' rows in the container list carry the labels the daemon sent.

**Depends on:** None

**Files:**
- Modify: `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts`
  — `VISIBLE_FIELDS_OF_OTHER_CONTAINERS` gains `"Labels"` as its last entry
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts` — `listRow` sends the
  container's labels as `Labels`, as real Docker does
- Test: `test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts`
- Modify: `docs/adr/0006-provision-docker-builder-on-container-list.md` — dated note

**Declarations:** None

**Flow:**

```text
GET /containers/json
└─► filterContainerList(daemonBody, agent) → rows
    └─► visibleFieldsOf(row) → the row's visible fields, now with Labels
```

1. `visibleFieldsOf`: copies `Labels` unchanged, like every other visible field. A row without
   `Labels` stays without it. Neither function's code changes, only the field list.
2. ADR 0006: append a note, dated when written and referencing #63, that reduced rows for other
   containers also carry `Labels`, because clients such as testcontainers read labels from every
   row. Leave the existing text unchanged.

**Test scenarios:**

In `container-operation-route-policies.test.ts`, replacing `[container-list] the agent's containers
are listed in full and others only by Id, Names, Image, Created, State, Status, and Ports`:
- `[container-list] the agent's containers are listed in full and other containers with their labels but without their mounts or command`

In `http-request-relay.test.ts`, replacing `a container listing shows other containers reduced to
their visible fields`:
- `a container listing shows other containers with their labels but without their mounts`

**Constraints:**
- Both replacements keep the existing assertions on the exact set of fields and on the agent's own
  row, and add `Labels`. The route policy test also checks the label values.
- Add `Labels` to the fake daemon's list rows before running the proxy test, so that it fails because
  the proxy drops the field.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts` — all tests pass

**Commit:** `fix: keep labels on other containers in the container list (#63)`
