# Task 02: Record the Docker builder among Agent Docker objects

**Objective:** An agent's Agent Docker objects remember which of its containers is its Docker builder, survive a restart with that fact, and forget it when that container is removed.

**Dependencies:** none.

**Files:**
- Modify: `src/runtime-security/docker-access/agent-docker-objects.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects-file.ts` (`parseState`, `emptyState`)
- Test: `test/runtime-security/docker-access/agent-docker-objects.test.ts`
- Test: `test/runtime-security/docker-access/agent-docker-objects-file.test.ts`

**Interfaces:**
- Produces (used by tasks 04, 06, 08):
  - `AgentDockerObjectsState.dockerBuilder: ContainerId | null`
  - `AgentDockerObjects.dockerBuilder(): ContainerId | null`
  - `AgentDockerObjects.recordDockerBuilder(id: ContainerId): Promise<void>` — adds the container and marks it as the Docker builder; resolves when the new state is saved.
  - Removing a container (`remove({ kind: "container", id })`) that is the recorded Docker builder clears the record.

- [ ] **Step 1: Write the failing tests**

In `agent-docker-objects.test.ts`, add `dockerBuilder: null,` after `anonymousVolumeCount: 0,` inside `createAggregate`'s state literal (before `...overrides`), and append:

```ts
test("a recorded Docker builder is one of the agent's containers and is saved with its state", async () => {
  const { objects, saves } = createAggregate();
  await objects.recordDockerBuilder(CONTAINER_ID);
  assert.equal(objects.dockerBuilder(), CONTAINER_ID);
  assert.equal(objects.hasContainer(CONTAINER_ID), true);
  assert.equal(saves.at(-1)?.dockerBuilder, CONTAINER_ID);
  assert.deepEqual(saves.at(-1)?.containers, [CONTAINER_ID]);
});

test("removing the Docker builder's container forgets it as the Docker builder", async () => {
  const { objects, saves } = createAggregate();
  await objects.recordDockerBuilder(CONTAINER_ID);
  await objects.remove({ kind: "container", id: CONTAINER_ID });
  assert.equal(objects.dockerBuilder(), null);
  assert.equal(saves.at(-1)?.dockerBuilder, null);
});

test("removing another container keeps the Docker builder", async () => {
  const { objects } = createAggregate({ containers: [OTHER_CONTAINER_ID] });
  await objects.recordDockerBuilder(CONTAINER_ID);
  await objects.remove({ kind: "container", id: OTHER_CONTAINER_ID });
  assert.equal(objects.dockerBuilder(), CONTAINER_ID);
});

test("a saved Docker builder that is not among the saved containers is ignored", () => {
  const { objects } = createAggregate({ dockerBuilder: CONTAINER_ID, containers: [] });
  assert.equal(objects.dockerBuilder(), null);
});
```

In `agent-docker-objects-file.test.ts`, append:

```ts
test("an agent's Docker builder is remembered after a restart", async () => {
  const fixture = await createFileFixture();
  try {
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    await objects.recordDockerBuilder(CONTAINER_ID);
    const reloaded = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.equal(reloaded.dockerBuilder(), CONTAINER_ID);
    assert.deepEqual(reloaded.containers(), [CONTAINER_ID]);
  } finally {
    await fixture.cleanup();
  }
});

test("a file saved before Docker builders existed loads with no Docker builder", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(fixture.directory, { recursive: true });
    const stored = {
      agentId: "agent-1",
      containers: [CONTAINER_ID],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
    };
    await writeFile(
      join(fixture.directory, `${AGENT_PATH_KEY}.json`),
      JSON.stringify(stored),
      "utf8",
    );
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.equal(objects.dockerBuilder(), null);
    assert.deepEqual(objects.containers(), [CONTAINER_ID]);
    assert.deepEqual(fixture.warnings, []);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/agent-docker-objects.test.ts test/runtime-security/docker-access/agent-docker-objects-file.test.ts`
Expected: FAIL — `objects.recordDockerBuilder is not a function`.

- [ ] **Step 3: Implement**

In `agent-docker-objects.ts`:

1. `AgentDockerObjectsState`: add after `anonymousVolumeCount`:

```ts
  /** The container that is the agent's Docker builder, or `null`; always one of `containers`. */
  readonly dockerBuilder: ContainerId | null;
```

2. `AgentDockerObjects` interface: add before `snapshot()`:

```ts
  /** The container recorded as the agent's Docker builder, or `null`. */
  dockerBuilder(): ContainerId | null;
  /**
   * Adds the container and records it as the agent's Docker builder, replacing any earlier record;
   * resolves when the new state is saved. Removing that container clears the record.
   */
  recordDockerBuilder(id: ContainerId): Promise<void>;
```

3. In the object returned by `createAgentDockerObjects`, add:

```ts
    dockerBuilder: () => objects.dockerBuilder,
    recordDockerBuilder: (id) =>
      change((current) => {
        current.containers.add(id);
        current.dockerBuilder = id;
      }),
```

4. `MutableObjects`: add `dockerBuilder: ContainerId | null;` after `anonymousVolumeCount`.

5. `mutableObjects`: add

```ts
    dockerBuilder:
      state.dockerBuilder !== null && state.containers.includes(state.dockerBuilder)
        ? state.dockerBuilder
        : null,
```

6. `snapshotOf`: add `dockerBuilder: objects.dockerBuilder,`.

7. `removeObject`, `case "container"`:

```ts
    case "container":
      objects.containers.delete(object.id);
      if (objects.dockerBuilder === object.id) objects.dockerBuilder = null;
      return;
```

In `agent-docker-objects-file.ts`:

- `parseState`: before the final `return`, add `const dockerBuilder = parseContainerId(candidate["dockerBuilder"]);` and return `{ agentId, containers, networks, volumes, anonymousVolumeCount, dockerBuilder }`.
- `emptyState`: add `dockerBuilder: null` to the returned object.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test test/runtime-security/docker-access/*.test.ts && pnpm run typecheck`
Expected: PASS. If another test builds an `AgentDockerObjectsState` literal, typecheck names it; add `dockerBuilder: null` there.

- [ ] **Step 5: Commit**

```bash
pnpm run format
git add src/runtime-security/docker-access test/runtime-security/docker-access
git commit -m "Record an agent's Docker builder among its Agent Docker objects"
```
