# Task 03: Read the container-inspect route name once

**Objective:** Replace the two `"container-inspect"` route-name comparisons in the provisioning step
with one private helper, without changing behavior. Improvement I2.

**Dependencies:** none.

## Files

- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts`

## Current state

The file has an exported `provisionDockerBuilderOnInspectOrList`, then private
`isProvisioningTrigger` and `preparationFailureMessage`. The route name `"container-inspect"` is
compared in two places: in the catch block of the exported function, and in
`isProvisioningTrigger`.

## Steps

- [x] **Step 1: Capture the baseline.**

  Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
  Expected: all tests pass. These tests cover both triggers: an inspect that provisions or
  returns 500 on failure, and a list that provisions or is only logged on failure. They are the
  behavior guard for this refactor, so no new test is needed.

- [x] **Step 2: Use the helper in the catch block.**

  In `provisionDockerBuilderOnInspectOrList`, replace:

  ```ts
      return matched.policy.route.name === "container-inspect"
        ? { kind: "error", status: 500, message }
        : null;
  ```

  with:

  ```ts
      return isContainerInspect(matched) ? { kind: "error", status: 500, message } : null;
  ```

- [x] **Step 3: Use the helper in `isProvisioningTrigger`.**

  Replace the whole function:

  ```ts
  /** Whether the request is a container list, or an inspect naming the agent's Docker builder. */
  function isProvisioningTrigger(matched: DockerRouteMatch, context: DockerProxyContext): boolean {
    const routeName = matched.policy.route.name;
    if (routeName === "container-list") return true;
    if (routeName !== "container-inspect") return false;
    const reference: string = targetContainerReference(matched);
    return reference === context.dockerBuilder.name;
  }
  ```

  with:

  ```ts
  /** Whether the request is a container list, or an inspect naming the agent's Docker builder. */
  function isProvisioningTrigger(matched: DockerRouteMatch, context: DockerProxyContext): boolean {
    if (matched.policy.route.name === "container-list") return true;
    if (!isContainerInspect(matched)) return false;
    const reference: string = targetContainerReference(matched);
    return reference === context.dockerBuilder.name;
  }
  ```

- [x] **Step 4: Add the helper.**

  Add this private function directly after `isProvisioningTrigger` and before
  `preparationFailureMessage` (a private helper sits after the first function that uses it):

  ```ts
  /** Whether the request is a container inspect, which buildx makes before it connects. */
  function isContainerInspect(matched: DockerRouteMatch): boolean {
    return matched.policy.route.name === "container-inspect";
  }
  ```

  After the edit, `"container-inspect"` appears exactly once in this file. Confirm with:
  `grep -c '"container-inspect"' src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts`
  Expected: `1`.

- [x] **Step 5: Verify.**

  Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
  Expected: same passing result as Step 1.

  Run: `pnpm run typecheck`
  Expected: exits 0.

  Run: `pnpm run format:check`
  Expected: exits 0 (run `pnpm run format` first if Prettier reports the file).

- [x] **Step 6: Round gate.**

  Run, in order: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`.
  Expected: all exit 0. `pnpm build` and `pnpm test:integration` are not part of this round (no
  behavior change); state in the handoff that they were not run.

- [x] **Step 7: Commit.**

  ```bash
  git add src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts
  git commit -m "refactor: read the container-inspect route name once in builder provisioning"
  ```

  Do not add a `Co-Authored-By` line.

## Expected outcome

Behavior is unchanged: a container list provisions and logs on failure, a container inspect naming
the Docker builder provisions and answers 500 on failure, and every other request is untouched. The
file's sections remain ordered: exported function, then private helpers with callers above callees.
