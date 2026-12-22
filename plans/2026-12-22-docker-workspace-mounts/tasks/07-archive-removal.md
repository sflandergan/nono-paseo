# Task 7: Remove the Docker workspace volume on archive

**Objective:** Remove an archived agent's Docker workspace volume after its containers, networks, and volumes, keeping the agent's file when that fails.

**Dependencies:** Tasks 1, 3, and 5.

**Consumes:**

```ts
// AgentDockerObjects
dockerWorkspaceVolume(): DockerWorkspaceVolume | null
forgetDockerWorkspaceVolume(): Promise<void>
// docker-access.ts
determineWorkspaceMounts(agentId, launch, context, deadline): Promise<void>
// test/runtime-security/docker-access/docker-access.test.ts (added by Task 3)
determineWorkspaceMounts(access: DockerAccess, fixture: Fixture): Promise<void>
savedAgentState(fixture: Fixture): Promise<Record<string, unknown>>
```

**Context:** `agent-docker-objects-removal.ts` removes containers, networks, then volumes, and deletes the agent's file once nothing is left; a failed removal keeps the file so the next plugin start retries. Removing a `local` bind volume never deletes files in the bound directory and works when the directory is gone.

**Files:**
- Modify: `src/runtime-security/docker-access/agent-docker-objects-removal.ts`
- Modify: `src/runtime-security/docker-access/docker-access.ts` (JSDoc of `archiveAgent`)
- Test: `test/runtime-security/docker-access/docker-access.test.ts`

- [ ] **Step 1: Write the failing tests**

In `docker-access.test.ts`, import `send` from `./docker-daemon-proxy/proxy-test-support.ts`, `type DockerDaemonProxy` from the proxy module, and `dockerWorkspaceVolumeName`. Add the helper (it uses `determineWorkspaceMounts` and `savedAgentState` from the earlier tests in this file):

```ts
/** Opens the agent with mounts available and creates one container that mounts its workspace. */
async function openWithWorkspaceMount(t: TestContext) {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const socketPath = await openAgent(access);
  assert.ok(socketPath !== null);
  await determineWorkspaceMounts(access, fixture);
  await writeFile(join(fixture.workspace, "kept.txt"), "kept");
  const proxy = { socketPath } as DockerDaemonProxy;
  const workspace = await realpath(fixture.workspace);
  const body = JSON.stringify({ Image: "alpine", HostConfig: { Binds: [`${workspace}:/w`] } });
  const reply = await send({ proxy }, "POST", "/v1.56/containers/create?name=app", body);
  assert.equal(reply.status, 201, reply.text);
  const volume = dockerWorkspaceVolumeName(agentIdFrom("agent-1"));
  return { fixture, access, volume };
}

test("archiving removes the Docker workspace volume after the containers and leaves workspace files", async (t) => {
  const { fixture, access, volume } = await openWithWorkspaceMount(t);
  await archiveAgent(access, "agent-1");
  // `removals` is this file's existing list of the daemon's DELETE paths.
  const removed = removals(fixture).map((path) => path.split("?")[0]!);
  assert.equal(removed.at(-1), `/volumes/${volume}`);
  assert.equal(removed.filter((path) => path.startsWith("/containers/")).length, 1);
  assert.equal(fixture.daemon.volume(volume), undefined);
  assert.equal(await readFile(join(fixture.workspace, "kept.txt"), "utf8"), "kept");
  await assert.rejects(savedAgentState(fixture));
});

test("archiving removes the Docker workspace volume when the workspace directory no longer exists", async (t) => {
  const { fixture, access, volume } = await openWithWorkspaceMount(t);
  await rm(fixture.workspace, { recursive: true });
  await archiveAgent(access, "agent-1");
  assert.equal(fixture.daemon.volume(volume), undefined);
  await assert.rejects(savedAgentState(fixture));
});

test("a Docker workspace volume the daemon refuses to remove keeps the agent's file for the next plugin start", async (t) => {
  const { fixture, access, volume } = await openWithWorkspaceMount(t);
  fixture.daemon.volumeRemoveStatus = 409;
  await archiveAgent(access, "agent-1");
  const state = await savedAgentState(fixture);
  assert.equal((state["dockerWorkspaceVolume"] as { name: string }).name, volume);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-access.test.ts`
Expected: FAIL, the last removed path is the container and the file is gone while the volume remains

- [ ] **Step 3: Remove the volume last**

In `remove`, replace the block from the volumes removal to the end with:

```ts
    await removeEach(daemon, objects.volumes(), volumePath, deps.logger, (name) =>
      objects.remove({ kind: "volume", name }),
    );
    await removeDockerWorkspaceVolume(daemon, objects, deps.logger);
    if (hasNothingLeft(objects)) {
      const buildxGone = await removeBuildxDirectoryOf(agentId);
      const dockerClientConfigurationGone =
        await removeDockerClientConfigurationDirectoryOf(agentId);
      if (buildxGone && dockerClientConfigurationGone) await files.delete(agentId);
    }
  }
```

Add after `removeEach` (import `type { AgentDockerObjects } from "./agent-docker-objects.ts"`):

```ts
/** Removing this volume never deletes files of the workspace directory it is bound to. */
async function removeDockerWorkspaceVolume(
  daemon: DockerDaemonClient,
  objects: AgentDockerObjects,
  logger: DockerAccessLogger,
): Promise<void> {
  const volume = objects.dockerWorkspaceVolume();
  if (volume === null) return;
  if (await removeFromDaemon(daemon, volumePath(volume.name), logger)) {
    await objects.forgetDockerWorkspaceVolume();
  }
}

function hasNothingLeft(objects: AgentDockerObjects): boolean {
  const listed =
    objects.containers().length + objects.networks().length + objects.volumes().length;
  return listed === 0 && objects.dockerWorkspaceVolume() === null;
}
```

Update the header comment and the `remove` JSDoc to say "containers first, then networks, then volumes, then the Docker workspace volume", and the same in the `archiveAgent` JSDoc of `docker-access.ts`.

- [ ] **Step 4: Verify and commit**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass

```bash
git add src/runtime-security test/runtime-security
git commit -m "Remove the Docker workspace volume when an agent is archived (#24)"
```
