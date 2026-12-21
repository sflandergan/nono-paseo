# Task 02: Drop the duplicate `Created` value assertion from the relay test

**Objective:** Leave the `Created` value check at the route-policy layer, and keep the relay test's
key-list assertion that proves the relay applies the field shaping. Improvement I1.

**Dependencies:** none.

## Why

`test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts`
(`[container-list] the agent's containers are listed in full and others only by Id, Names, Image,
Created, State, Status, and Ports`) already asserts that a reduced row carries `Created` with its
daemon value. The relay test proves a different thing: that the relay applies the route policy's
shaping to the daemon reply. Its `Object.keys(otherRow).sort()` assertion, which includes
`"Created"`, already proves that. The extra value assertion repeats the policy-layer check.

## Files

- Modify: `test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts`
  (the test `a container listing shows other containers reduced to their visible fields`, near
  line 144)

## Steps

- [x] **Step 1: Remove the value assertion.**

  In that test, delete exactly this line:

  ```ts
    assert.equal(otherRow["Created"], 1700000000);
  ```

  Keep everything else, including `"Created"` in the sorted key list:

  ```ts
    assert.deepEqual(Object.keys(otherRow).sort(), [
      "Created",
      "Id",
      "Image",
      "Names",
      "Ports",
      "State",
      "Status",
    ]);
    assert.ok("Mounts" in (rows.find((row) => row["Id"] === id) ?? {}));
  ```

  Do not touch `fake-docker-daemon.ts`: the fake's `Created: 1700000000` row field is still needed
  so the key list contains `Created`.

- [x] **Step 2: Run the test file.**

  Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts`
  Expected: all tests pass, including `a container listing shows other containers reduced to their
  visible fields`.

- [x] **Step 3: Check that the policy-layer assertion remains.**

  Run: `grep -n "Created" test/runtime-security/docker-access/request-policy/container-operation-route-policies.test.ts`
  Expected: the `OTHER_ROW` field, the expected reduced row, and the field list still contain
  `Created`.

- [x] **Step 4: Format check.**

  Run: `pnpm run format:check`
  Expected: exits 0.

- [x] **Step 5: Commit.**

  ```bash
  git add test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts
  git commit -m "test: assert the Created value only at the route-policy layer"
  ```

  Do not add a `Co-Authored-By` line.

## Expected outcome

The relay test asserts the reduced key set (including `Created`) and no longer repeats the value
assertion. No production code changes.
