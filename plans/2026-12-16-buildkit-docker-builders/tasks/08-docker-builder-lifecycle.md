# Task 08: Docker builder lifecycle at archive and plugin start

**Objective:** Archiving an agent (or finding it archived or missing at plugin start) removes its Docker builder with its other Agent Docker objects and deletes its buildx directory; at plugin start every running Docker builder of a live agent gets an idle timer.

**Dependencies:** tasks 06 (`DockerBuilders.forget`, `armWhenRunning`), 07 (`removeBuildxDirectory`, `createDockerAccess` wiring).

**Files:**
- Modify: `src/runtime-security/docker-access/agent-docker-objects-removal.ts`
- Modify: `src/runtime-security/docker-access/archived-agent-clean-up.ts`
- Modify: `src/runtime-security/docker-access/docker-access.ts` (`createDockerAccess`)
- Test: `test/runtime-security/docker-access/docker-access.test.ts`

**Interfaces:**
- Consumes: `DockerBuilders.forget(agentId)`, `DockerBuilders.armWhenRunning(agentId, objects)`, `removeBuildxDirectory(paseoHome, agentId)`.
- Produces:
  - `AgentDockerObjectsRemovalDependencies` gains `readonly resolvePaseoHome: () => Promise<DirectoryPath>` and `readonly dockerBuilders: Pick<DockerBuilders, "forget">`. `remove(agentId)` forgets the agent's idle timer first, and once every Agent Docker object is gone deletes the agent's buildx directory before its file.
  - `ArchivedAgentCleanUpDependencies` gains `readonly dockerBuilders: Pick<DockerBuilders, "armWhenRunning">`. For each live agent the clean-up arms its running Docker builder's idle timer.

- [ ] **Step 1: Write the failing tests**

In `test/runtime-security/docker-access/docker-access.test.ts` add imports `DOCKER_BUILDER_IMAGE`, `buildxDirectoryFor`, `dockerBuilderNameFor` if task 07 has not already added them, plus `stat` from `node:fs/promises`, `createAgentDockerObjectsRemoval` (from `…/docker-access/agent-docker-objects-removal.ts`) and `unixSocketPath` (from `…/docker-access/unix-socket-path.ts`), then append:

```ts
const SHORT_IDLE_ENV = { NONO_PASEO_DOCKER_BUILDER_IDLE_MS: "60" };

async function seedRunningDockerBuilder(
  fixture: Fixture,
  agentId: string,
  character: string,
): Promise<ContainerId> {
  const id = parseContainerId(character.repeat(64));
  assert.ok(id !== null);
  fixture.daemon.addContainer(`builder-of-${agentId}`, id, {
    image: DOCKER_BUILDER_IMAGE,
    running: true,
  });
  const objects = await loadObjects(fixture, agentId);
  await objects.recordDockerBuilder(id);
  return id;
}

function stopRequests(fixture: Fixture): string[] {
  return fixture.daemon.received
    .filter((entry) => entry.method === "POST" && entry.path.endsWith("/stop"))
    .map((entry) => entry.path);
}

test("archiving an agent removes its Docker builder with its other containers and deletes its buildx directory", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const builderId = await seedRunningDockerBuilder(fixture, "agent-1", "a");
  const opening = await openOpening(access);
  const directory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"));
  assert.ok(opening?.buildx);
  await stat(directory);
  await archiveAgent(access, "agent-1");
  assert.ok(removals(fixture).includes(`/containers/${builderId}?force=1&v=1`));
  await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("archiving an agent that never created a Docker object still deletes its buildx directory", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await openOpening(access);
  await archiveAgent(access, "agent-1");
  await assert.rejects(stat(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"))), {
    code: "ENOENT",
  });
});

test("archiving an agent keeps its buildx directory while one of its Docker objects cannot be removed", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await openOpening(access);
  fixture.daemon.volumeRemoveStatus = 409;
  await seedDockerObjects(fixture, "agent-1");
  await archiveAgent(access, "agent-1");
  await stat(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1")));
});

test("removing an agent's Docker objects first forgets the idle timer of its Docker builder", async (t) => {
  const fixture = await createFixture(t);
  const forgotten: string[] = [];
  const files = agentFiles(fixture);
  const removal = createAgentDockerObjectsRemoval({
    logger: { warn: (message) => fixture.warnings.push(message) },
    daemonSocket: {
      available: async () => unixSocketPath(fixture.daemon.socketPath, "Docker daemon socket"),
    },
    loadAgentDockerObjectsFiles: async () => files,
    resolvePaseoHome: async () => fixture.canonicalHome,
    dockerBuilders: { forget: (agentId) => forgotten.push(agentId) },
  });
  await removal.remove(agentIdFrom("agent-1"));
  assert.deepEqual(forgotten, ["agent-1"]);
});

test("the plugin-start clean-up arms the idle stop of a live agent's running Docker builder", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture, {
    DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
    PATH: fixture.binDirectory,
    ...SHORT_IDLE_ENV,
  });
  const builderId = await seedRunningDockerBuilder(fixture, "agent-live", "a");
  await openAgent(access, "agent-other", hookContext({ "agent-live": "live" }));
  await eventually(
    () => stopRequests(fixture).includes(`/containers/${builderId}/stop`),
    "the idle stop of the live agent's Docker builder",
  );
  assert.equal(fixture.daemon.container(builderId)?.running, false);
});

test("the plugin-start clean-up removes the Docker builder and buildx directory of an archived agent and does not stop it", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture, {
    DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
    PATH: fixture.binDirectory,
    ...SHORT_IDLE_ENV,
  });
  const builderId = await seedRunningDockerBuilder(fixture, "agent-archived", "b");
  const directory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-archived"));
  await mkdir(directory, { recursive: true });
  await openAgent(access, "agent-other", hookContext({ "agent-archived": "archived" }));
  await access.shutdown();
  assert.ok(removals(fixture).includes(`/containers/${builderId}?force=1&v=1`));
  await assert.rejects(stat(directory), { code: "ENOENT" });
  assert.deepEqual(stopRequests(fixture), []);
});
```

(Import `parseContainerId` and `type ContainerId` already exist at the top of the file; `mkdir` is already imported; add `stat` and `eventually`.)

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-access.test.ts`
Expected: FAIL — the buildx directory still exists after archive, and no idle stop is ever requested for a live agent's Docker builder.

- [ ] **Step 3: Implement**

`agent-docker-objects-removal.ts`: add imports

```ts
import { describeError } from "../error-description.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import { removeBuildxDirectory } from "./docker-builder/buildx-builder-definition.ts";
import type { DockerBuilders } from "./docker-builder/docker-builders.ts";
```

Add to `AgentDockerObjectsRemovalDependencies`:

```ts
  /** Resolves the canonical Paseo home directory. */
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  /** Forgets an agent's Docker builder idle timer. */
  readonly dockerBuilders: Pick<DockerBuilders, "forget">;
```

At the top of `remove` (before the daemon socket check) add `deps.dockerBuilders.forget(agentId);`. Replace the final `if (…=== 0) { await files.delete(agentId); }` with:

```ts
    if (objects.containers().length + objects.networks().length + objects.volumes().length === 0) {
      await removeBuildxDirectoryOf(agentId);
      await files.delete(agentId);
    }
```

and add inside `createAgentDockerObjectsRemoval`, before `return { remove };`:

```ts
  /** The buildx directory goes before the file, so a failure leaves the file to retry from. */
  async function removeBuildxDirectoryOf(agentId: AgentId): Promise<void> {
    try {
      await removeBuildxDirectory(await deps.resolvePaseoHome(), agentId);
    } catch (error) {
      deps.logger.warn(
        `nono-paseo: removing the buildx directory of agent "${agentId}" failed (${describeError(error)}); it stays on disk`,
      );
    }
  }
```

Update the file's header/doc to mention the buildx directory and the idle timer.

`archived-agent-clean-up.ts`: import `type DockerBuilders`; add to dependencies `readonly dockerBuilders: Pick<DockerBuilders, "armWhenRunning">;` ("Arms the idle stop of a live agent's running Docker builder."); change the loop in `cleanUpArchivedAgents` to:

```ts
  for (const agentId of await files.agentsWithFiles()) {
    if (await isArchivedOrMissing(agentId, context, deps.logger)) {
      await deps.removal.remove(agentId);
    } else {
      // No build can be in progress at plugin start, because every build connection runs through
      // a proxy in this process; arming instead of stopping avoids racing a build that starts
      // right after the first hook.
      await deps.dockerBuilders.armWhenRunning(agentId, await files.getOrCreate(agentId));
    }
  }
```

Update the header to "removes archived and missing agents' Docker objects and arms the idle stop of live agents' running Docker builders".

`docker-access.ts`: pass `resolvePaseoHome` and `dockerBuilders` to `createAgentDockerObjectsRemoval({...})` and `dockerBuilders` to `createArchivedAgentCleanUp({...})`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm test && pnpm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm run format
git add src test
git commit -m "Remove an archived agent's Docker builder and arm idle stops at plugin start"
```
