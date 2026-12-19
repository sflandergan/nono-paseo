# Task 01 — Docker builder lifecycle races

**Objective:** Archiving an agent during provisioning removes the Docker builder that the
provisioning creates and leaves no idle countdown behind, and a build cannot start against a
Docker builder whose idle stop is still in progress.

**Findings:** F1 (medium) and F3 (low) from review round 01 of PR #29.

## Context

All paths are under `src/runtime-security/docker-access/` unless they are absolute.

- `docker-builder/docker-builders.ts` composes the plugin-wide Docker builders:
  - `forAgent(agentId, objects)` stores `objects` in `objectsByAgent` and creates a new
    `DockerBuilderProvisioner`.
  - `provision()` awaits `provisioner.provision()` and then calls `idleWatchdog.start(agentId)`.
  - `stopIdleWatchdog(agentId)` stops the countdown and deletes the agent from `objectsByAgent`.
  - `stopBuilder(agentId)` is the watchdog's stop callback. It does nothing when the agent is no
    longer in `objectsByAgent`.
- `docker-builder/docker-builder-provisioner.ts` shares one in-flight provisioning per provisioner
  (`inFlight ??= …`).
- `agent-docker-objects-removal.ts` `remove(agentId)` does three things in order:
  - It calls `deps.dockerBuilders.stopIdleWatchdog(agentId)` synchronously.
  - It lists `objects.containers()` and removes each one.
  - Once nothing is left, it deletes the buildx directory and the objects file.
- `docker-access.ts` `archiveAgent` calls `proxyRegistry.stop(agentId)`, which only destroys the
  proxy's sockets. A relay already inside `provision()` keeps running.

**F1 failure:** an inspect of the Docker builder name is provisioning, which can take minutes on
the first pull. The agent is archived during that time:
- Removal lists the containers before the builder is recorded, so the new builder is never removed.
- `idleWatchdog.start` then creates a fresh countdown, but its stop does nothing because the agent
  was already forgotten. The builder keeps running until the next plugin start.
- The recording's queued save can write the objects file again after `files.delete`.
- After `shutdown()`, `close()` does not prevent a later `start()` either.

**F3 failure:** the idle countdown fires and `POST /containers/{id}/stop` is in flight. Meanwhile
a new inspect provisions, sees `State.Running === true`, and returns. buildx attaches its exec,
and the stop then kills that build.

## Files

- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts`
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builders.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects-removal.ts`
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts`
- Test: `test/runtime-security/docker-access/docker-access.test.ts`

## Steps

- [ ] **Fake daemon can hold container creates.** In `fake-docker-daemon.ts`, add
  `holdCreates: boolean` and `releaseCreates(): void`, modelled on `holdExecLookups` and
  `releaseExecLookups`. While `holdCreates` is true, `POST /containers/create` answers only when
  `releaseCreates()` is called. Document both on the `FakeDockerDaemon` interface.

- [ ] **Failing test (F1, builders level).** In `docker-builders.test.ts`, add
  `"forgetting an agent waits for its provisioning and leaves no idle countdown"`:
  1. Set `daemon.holdCreates = true`.
  2. Start `builders.forAgent(AGENT_ID, objects).provision()` without awaiting it.
  3. Wait until a create has been received, using `eventually` on `daemon.received`.
  4. Call `const forgotten = builders.forgetAgent(AGENT_ID)`.
  5. Assert that `forgotten` has not settled after `IDLE_MS`. Use a settled flag set in `.then`.
  6. Call `daemon.releaseCreates()`, then await the provisioning and `forgotten`.
  7. Assert that `objects.dockerBuilder()` is not `null`, so removal can see the builder.
  8. Wait `IDLE_MS * 3` and assert that the builder still runs and `stops(daemon) === 0`.

- [ ] **Failing test (F1, archive level).** In `docker-access.test.ts`, add
  `"archiving an agent while its Docker builder is being provisioned removes the builder and its file"`:
  1. Open the agent.
  2. Set `fixture.daemon.holdCreates = true`.
  3. Send `GET /containers/<dockerBuilderNameFor(agent-1)>/json` to the opening's socket without
     awaiting it. Use the same HTTP-over-unix-socket approach as the file's `pingStatus` helper;
     the answer does not matter.
  4. Wait for the create to arrive, then start `access.archiveAgent(...)`.
  5. Call `fixture.daemon.releaseCreates()` and await the archive.
  6. Assert that the fake daemon has no container named after the Docker builder, the agent's
     objects file does not exist, and its buildx directory does not exist.

- [ ] **Failing test (F3).** In `docker-builders.test.ts`, add
  `"a build that inspects while an idle stop is in progress finds the Docker builder running afterwards"`.
  1. Make the fake daemon's stop slow: add `stopDelayMs: number` (default `0`) to
     `fake-docker-daemon.ts`. The stop marks the container stopped only after that delay, then
     answers `204`.
  2. Provision, then wait until a stop has been received but the container still runs.
  3. Call `provision()` again and await it.
  4. Assert `daemon.container(BUILDER_NAME)?.running === true` after the stop has completed.

- [ ] **Verify the tests fail:**
  `node --test test/runtime-security/docker-access/docker-builder/docker-builders.test.ts test/runtime-security/docker-access/docker-access.test.ts`.
  Expected: the three new tests fail.

- [ ] **Provisioner exposes its in-flight operation.** In `docker-builder-provisioner.ts`, add this
  to `DockerBuilderProvisioner`:

  ```ts
  /** Resolves once any provisioning in progress has finished, whether it succeeded or failed. */
  settled(): Promise<void>;
  ```

  Implement it as `inFlight === null ? Promise.resolve() : inFlight.then(() => {}, () => {})`.

- [ ] **Docker builders track agents, stops, and closing.** In `docker-builders.ts`:
  1. Keep one provisioner per agent in `provisioners: Map<AgentId, DockerBuilderProvisioner>`.
     `forAgent` reuses the stored provisioner when `objectsByAgent.get(agentId) === objects`, and
     otherwise creates and stores a new one. Reopening a proxy then shares an in-flight
     provisioning.
  2. Keep `stopsInFlight: Map<AgentId, Promise<void>>`. `stopBuilder` stores its stop promise and
     removes it in `finally` if the entry is still the same promise.
  3. Keep a `closed` flag that `close()` sets.
  4. Make the agent's `provision()` do the following, in order:
     - Await `stopsInFlight.get(agentId)` with rejections ignored.
     - Await `provisioner.provision()`.
     - Call `idleWatchdog.start(agentId)` only when `!closed &&
       objectsByAgent.get(agentId) === objects`.
  5. Replace `stopIdleWatchdog(agentId): void` with:

     ```ts
     /**
      * Forgets an archived agent: stops its idle watchdog, so no countdown runs for it again, and
      * resolves once any provisioning in progress has finished, so the caller sees every container
      * that provisioning recorded.
      */
     forgetAgent(agentId: AgentId): Promise<void>;
     ```

     The implementation reads the provisioner, deletes the agent from `objectsByAgent` and
     `provisioners`, calls `idleWatchdog.stop(agentId)`, awaits `provisioner?.settled()`, and then
     calls `idleWatchdog.stop(agentId)` again. The second stop drops any countdown that a
     concurrent `provision()` started before it saw that the agent was forgotten.
  6. Update the `DockerBuilders` interface JSDoc for `provision`, `forgetAgent`, and `close`.

- [ ] **Removal waits before listing.** In `agent-docker-objects-removal.ts`:
  - Change the dependency to `Pick<DockerBuilders, "forgetAgent">`.
  - Make `remove` start with `await deps.dockerBuilders.forgetAgent(agentId);`, before checking
    the daemon socket and listing containers.
  - Update the interface JSDoc ("Forgets the agent's Docker builder, waiting for its provisioning,
    then removes…").
  - Update the docs on `createDockerAccess` / `archiveAgent` in `docker-access.ts` the same way.

- [ ] **Update callers and tests.** Rename `stopIdleWatchdog` to `forgetAgent` everywhere. Check
  with `grep -rn stopIdleWatchdog src test`, which should end up empty. Existing tests that
  called `builders.stopIdleWatchdog(AGENT_ID)` now `await builders.forgetAgent(AGENT_ID)`.

- [ ] **Verify the tests pass:** run the same `node --test` command; all tests pass. Then run
  `pnpm run typecheck`, `pnpm run format`, and `pnpm test`.

- [ ] **Commit:** `Wait for an archived agent's Docker builder provisioning and serialize idle stops`
