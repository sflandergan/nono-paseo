# Task 02 — Show creation time in reduced container rows

## Objective

Add `Created` to the fields kept for other containers' listing rows, so `docker ps` renders
their real creation time instead of the Unix epoch ("57 years ago"), while the agent's own
rows remain whole and unchanged.

## Files

- Modify: `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts:28-36`
- Test: `test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts:267-316`
- Test support: `test/runtime-security/docker-access/fake-docker-daemon.ts:541-551`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts:144-160`

## Dependencies

None for the production change (independent of Task 01), but execute after Task 01 so the
fake-daemon listing test in `http-request-relay.test.ts` runs against the final relay.
Interfaces used are unchanged by Task 01.

## Interfaces

- Consumes:
  - `VISIBLE_FIELDS_OF_OTHER_CONTAINERS` (lines 29-36 of the route-policy module), currently
    `["Id", "Names", "Image", "State", "Status", "Ports"]`.
  - `filterContainerList(daemonBody, agent)` (line 165), which maps the agent's own rows whole
    and every other row through `visibleFieldsOf` (lines 172-180) in `VISIBLE_FIELDS...` order.
  - The `container-list` route-policy test harness (`requestPolicyFor` /
    `replyBody("container-list", ...)`) in the route-policy test file.
  - The fake daemon's `listRow(container)` (lines 541-551), which currently emits
    `Id, Names, Image, State, Status, Ports, Mounts` and no `Created`.
- Produces:
  - `VISIBLE_FIELDS_OF_OTHER_CONTAINERS` gains `"Created"` immediately after `"Image"`:
    `["Id", "Names", "Image", "Created", "State", "Status", "Ports"]`. Because
    `visibleFieldsOf` emits fields in this order, reduced rows serialize keys in exactly this
    order when present (the tests assert key order).
  - The fake daemon's list rows carry `Created: 1700000000`, so proxy-level listing tests
    observe the field end to end.
  - No other behavior changes: agent rows are returned whole (any `Created` the daemon sends
    was already kept), non-object rows still become `{}`, non-array bodies unchanged.

## Background for this task (read before Step 1)

- Reduced rows exist so an agent sees other containers' identity (`Names`, `Image`, `Ports`,
  `State`, `Status`) without their mounts, labels, or command. `Created` (epoch seconds)
  discloses only a creation timestamp; `Status` already discloses relative age ("Up 2
  hours"), so this adds no new category of information (spec, Security considerations).
- The route-policy test at line 279 is named
  "[container-list] the agent's containers are listed in full and others only by Id, Names,
  Image, State, Status, and Ports" and asserts the reduced row by deep equality and exact
  `Object.keys` order. `OTHER_ROW` (lines 267-277) currently has no `Created` field.
- The proxy-level test at `http-request-relay.test.ts:144` ("a container listing shows other
  containers only by name, image, and state") asserts the sorted keys of the other container's
  row as `["Id", "Image", "Names", "Ports", "State", "Status"]`. Once the fake daemon emits
  `Created` and the policy keeps it, this expectation must gain `"Created"`.

## Steps

- [ ] **Step 1: Write the failing route-policy expectations**

In `test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts`:

1. Add `Created` to `OTHER_ROW`. Replace lines 267-277:

```ts
const OTHER_ROW = {
  Id: OTHER_CONTAINER_ID,
  Names: ["/other-db"],
  Image: "postgres",
  State: "running",
  Status: "Up 2 minutes",
  Ports: [],
  Mounts: [{ Source: "/home/user/secrets" }],
  Labels: { secret: "value" },
  Command: "postgres --password=x",
};
```

with:

```ts
const OTHER_ROW = {
  Id: OTHER_CONTAINER_ID,
  Names: ["/other-db"],
  Image: "postgres",
  Created: 1700000000,
  State: "running",
  Status: "Up 2 minutes",
  Ports: [],
  Mounts: [{ Source: "/home/user/secrets" }],
  Labels: { secret: "value" },
  Command: "postgres --password=x",
};
```

(`AGENT_ROW` above it stays unchanged: agent rows are whole either way, and this test must
keep proving they are returned byte-for-byte.)

2. Update the test name and expectations at lines 279-305. Replace the test name line:

```ts
test("[container-list] the agent's containers are listed in full and others only by Id, Names, Image, State, Status, and Ports", () => {
```

with:

```ts
test("[container-list] the agent's containers are listed in full and others only by Id, Names, Image, Created, State, Status, and Ports", () => {
```

and replace the expected reduced row and key order:

```ts
  assert.deepEqual(filtered[1], {
    Id: OTHER_CONTAINER_ID,
    Names: ["/other-db"],
    Image: "postgres",
    State: "running",
    Status: "Up 2 minutes",
    Ports: [],
  });
  assert.deepEqual(Object.keys(filtered[1] as object), [
    "Id",
    "Names",
    "Image",
    "State",
    "Status",
    "Ports",
  ]);
```

with:

```ts
  assert.deepEqual(filtered[1], {
    Id: OTHER_CONTAINER_ID,
    Names: ["/other-db"],
    Image: "postgres",
    Created: 1700000000,
    State: "running",
    Status: "Up 2 minutes",
    Ports: [],
  });
  assert.deepEqual(Object.keys(filtered[1] as object), [
    "Id",
    "Names",
    "Image",
    "Created",
    "State",
    "Status",
    "Ports",
  ]);
```

The neighboring test "[container-list] an other row keeps only the visible fields it has"
(lines 307-316) needs no change: its input row has no `Created`, so it still keeps only
`Id` and `Names`.

- [ ] **Step 2: Run the route-policy test to verify it fails**

Run: `node --test test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts`
Expected: FAIL in "[container-list] the agent's containers are listed in full and others
only by Id, Names, Image, Created, State, Status, and Ports" — the reduced row is missing
`Created` (deep-equal mismatch). All other tests in the file pass.

- [ ] **Step 3: Add `Created` to the visible fields**

In `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts`,
replace lines 29-36:

```ts
const VISIBLE_FIELDS_OF_OTHER_CONTAINERS = [
  "Id",
  "Names",
  "Image",
  "State",
  "Status",
  "Ports",
] as const;
```

with:

```ts
const VISIBLE_FIELDS_OF_OTHER_CONTAINERS = [
  "Id",
  "Names",
  "Image",
  "Created",
  "State",
  "Status",
  "Ports",
] as const;
```

Nothing else in the module changes: `filterContainerList` and `visibleFieldsOf` already keep
whichever listed fields a row has, in this order.

- [ ] **Step 4: Run the route-policy test to verify it passes**

Run: `node --test test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts`
Expected: PASS (all tests in the file, including the renamed container-list test).

- [ ] **Step 5: Make the fake daemon emit `Created` and update the proxy listing test**

In `test/runtime-security/docker-access/fake-docker-daemon.ts`, replace `listRow`
(lines 541-551):

```ts
function listRow(container: FakeContainer): Record<string, unknown> {
  return {
    Id: container.id,
    Names: [`/${container.name}`],
    Image: "alpine",
    State: "running",
    Status: "Up",
    Ports: [],
    Mounts: [{ Source: "/secret" }],
  };
}
```

with:

```ts
function listRow(container: FakeContainer): Record<string, unknown> {
  return {
    Id: container.id,
    Names: [`/${container.name}`],
    Image: "alpine",
    Created: 1700000000,
    State: "running",
    Status: "Up",
    Ports: [],
    Mounts: [{ Source: "/secret" }],
  };
}
```

In `test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts`,
replace the test at lines 144-160:

```ts
test("a container listing shows other containers only by name, image, and state", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const rows = (await send(fixture, "GET", "/v1.56/containers/json?all=1")).json as Array<
    Record<string, unknown>
  >;
  const otherRow = rows.find((row) => row["Id"] === OTHER_CONTAINER_ID) ?? {};
  assert.deepEqual(Object.keys(otherRow).sort(), [
    "Id",
    "Image",
    "Names",
    "Ports",
    "State",
    "Status",
  ]);
  assert.ok("Mounts" in (rows.find((row) => row["Id"] === id) ?? {}));
});
```

with:

```ts
test("a container listing shows other containers reduced to their visible fields, creation time included", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const rows = (await send(fixture, "GET", "/v1.56/containers/json?all=1")).json as Array<
    Record<string, unknown>
  >;
  const otherRow = rows.find((row) => row["Id"] === OTHER_CONTAINER_ID) ?? {};
  assert.deepEqual(Object.keys(otherRow).sort(), [
    "Created",
    "Id",
    "Image",
    "Names",
    "Ports",
    "State",
    "Status",
  ]);
  assert.equal(otherRow["Created"], 1700000000);
  assert.ok("Mounts" in (rows.find((row) => row["Id"] === id) ?? {}));
});
```

(Note: since Task 01, the list in this test also provisions the Docker builder through the
fixture's real provisioner; the test finds rows by ID, so the extra whole builder row does
not affect these assertions.)

- [ ] **Step 6: Run the affected tests and static checks**

Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
Expected: PASS (all tests in both files).

Run: `pnpm run typecheck`
Expected: PASS.

Run: `pnpm run format`
Expected: completes.

Run: `pnpm run format:check`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts test/runtime-security/docker-access/fake-docker-daemon.ts test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts
git commit -m "feat: show creation time in reduced container listing rows"
```

## Acceptance checks

- Reduced rows for other containers include `Created` (route-policy test, exact key order
  `Id, Names, Image, Created, State, Status, Ports`).
- Agent rows are still returned whole and unchanged (`AGENT_ROW` deep-equal assertion).
- Proxy-level listing through the fake daemon shows `Created` on the reduced row and keeps
  `Mounts` only on the agent's own row.
- No other visible fields are added or removed.
