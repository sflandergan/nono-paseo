# Task 4: Mount permission

**Objective:** Name the launch wrap and denied path for what they are, reset the permission in its own step, test the refusal instead of the log, and remove an unused field (F6, F7, F10, F12, F18).

**Dependencies:** task 1 (it edits `nono-directory-access.ts` too).

**Files** (under `src/runtime-security/` unless stated)

- Modify: `docker-access/docker-access.ts`, `docker-access/agent-docker-objects.ts`
- Modify: `docker-access/docker-workspace-mounts/mount-permission-check.ts`, `docker-access/docker-workspace-mounts/denied-paths-in-workspace.ts`
- Modify: `profile-application/nono-directory-access.ts`
- Test: `test/runtime-security/docker-access/docker-access.test.ts`, `test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`, `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts`

## Steps

- [ ] In `docker-access.test.ts`, replace the test "an agent whose workspace directory nono does not grant opens with Docker access and the reason is reported", and add `messageOf` to the import from `./docker-daemon-proxy/proxy-test-support.ts`:

```ts
test("an agent whose workspace directory nono does not grant opens with Docker access and its host bind mounts are refused with the reason", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const socketPath = await openAgent(access);
  assert.ok(socketPath !== null);
  await prepareMounts(access, fixture, "denied");
  const proxy = { socketPath } as DockerDaemonProxy;
  const workspace = await realpath(fixture.workspace);
  const body = JSON.stringify({ Image: "alpine", HostConfig: { Binds: [`${workspace}:/w`] } });
  const reply = await send({ proxy }, "POST", "/v1.56/containers/create?name=app", body);
  assert.equal(reply.status, 403, reply.text);
  assert.match(messageOf(reply), /may not use Docker workspace mounts: nono grants no access/);
});
```

- [ ] Run `node --test test/runtime-security/docker-access/docker-access.test.ts`. It passes: the behaviour exists, and only the assertion changes.
- [ ] In `docker-access.ts`, separate the reset from the save:

```ts
async function agentDockerObjectsOf(agentId: AgentId): Promise<AgentDockerObjects> {
  const files = await loadAgentDockerObjectsFiles();
  return files.getOrCreate(agentId);
}
```

  Import the `AgentDockerObjects` type, delete `saveAgentFile`, use the helper in `prepareMounts`, and write in `openAgent` where `saveAgentFile` was called:

```ts
const objects = await agentDockerObjectsOf(agentId);
objects.resetMountPermission();
await objects.saveState();
```

- [ ] Rename `nonoCommand` to `launchWrap` in `docker-access.ts`, `mount-permission-check.ts`, `nono-directory-access.ts`, and the two test files named above. `grep -rn nonoCommand src test/runtime-security` then prints nothing; the integration suite's own `nonoCommand` fields stay.
- [ ] In `denied-paths-in-workspace.ts`, rename the parameter `denied` of `reachesInto` and the loop variable in `findDeniedPathInWorkspace` to `deniedPath`.
- [ ] Remove `dockerWorkspaceVolume` from `AgentDockerObjectsSnapshot` and `snapshotObjects` in `agent-docker-objects.ts`. Keep it in `AgentDockerObjectsState`, `MutableObjects`, `mutableObjects`, and `snapshotOf`, where the comment "Recorded before the volume is created, so clean-up always finds it." stays. Move the removed field's comment to the `dockerWorkspaceVolume()` method: ``/** Kept apart from `volumes()`, so the agent cannot reach it by name. */``
- [ ] In `request-policy-test-support.ts`, remove the `dockerWorkspaceVolume` option, its use in `snapshot`, and the unused import.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0.
- [ ] Commit the changed files:

```text
Separate resetting the mount permission from saving the agent file (#24)
```
