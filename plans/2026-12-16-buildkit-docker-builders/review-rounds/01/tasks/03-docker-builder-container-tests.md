# Task 03 — Docker builder container tests and wording

**Objective:** The Docker builder container's create body is asserted once, as a literal, by
the test that observes what is sent to the daemon. The body function is no longer exported only
for tests, and the module says plainly what is fixed about the configuration.

**Findings:** F10 (PR thread 4987379835, "Why is this exported?") and F11 (PR thread
4987374032, "What's meant with reviewed?").

## Context

- In `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`:
  - The header comment says "its reviewed configuration".
  - `dockerBuilderContainerBody(agentId)` is exported. Only this module and
    `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts` use it.
- In `docker-builder-container.test.ts`:
  - `"the Docker builder container is rootless BuildKit with only seccomp unconfined widened"`
    asserts the body function's literal output.
  - `"the Docker builder container is created under the agent's Docker builder name from its reviewed configuration"`
    compares the sent body to `dockerBuilderContainerBody(AGENT_ID)` itself, which proves nothing
    about the configuration.
- `docs/TESTING.md` says to test at the lowest layer that observes the behavior, and to name the
  situation rather than internal labels.

## Files

- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`

## Steps

- [ ] **Merge the two tests into one named after the behavior:**
  `"the Docker builder container is created under the agent's Docker builder name as rootless BuildKit with only seccomp unconfined widened"`.
  It creates the container through `createDockerBuilderContainer`, then asserts the create path
  `/containers/create?name=<BUILDER_NAME>` and deep-equals the parsed sent body against this
  literal:

  ```ts
  {
    Image: DOCKER_BUILDER_IMAGE,
    Cmd: ["--oci-worker-no-process-sandbox"],
    Labels: { "nono-paseo.agent": "agent-1" },
    HostConfig: { SecurityOpt: ["seccomp=unconfined"] },
  }
  ```

  It also asserts that the created container's ID is returned. Remove the
  `dockerBuilderContainerBody` import.

- [ ] **Run** `node --test test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`.
  Expected: it passes, because the behavior is unchanged.

- [ ] **Make `dockerBuilderContainerBody` private.** Drop `export` and move the function below the
  exported functions, after `createDockerBuilderContainer`, which is its first caller. Keep its
  comment.

- [ ] **Clarify the wording.** Header comment:

  > The Docker builder's container: its fixed security configuration (ADR 0004) and the daemon
  > calls that create, inspect, start, stop, and remove it on the agent's behalf.

  Check the rest of the file and the test names for "reviewed", using
  `grep -n reviewed src/runtime-security/docker-access/docker-builder test/runtime-security/docker-access/docker-builder -r`,
  and reword any hits the same way.

- [ ] **Verify:** run the focused test again, then `pnpm run typecheck` and `pnpm run format`.

- [ ] **Commit:** `Assert the Docker builder's create body once and keep it private`
