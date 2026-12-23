# Task 1: Volume name in preparation failures

**Objective:** Hide the Docker workspace volume's name when preparing a mount fails before the volume is recorded (F1).

**Dependencies:** none.

**Files** (under `src/runtime-security/docker-access/` unless stated)

- Modify: `docker-workspace-mounts/docker-workspace-volume.ts`, `docker-workspace-mounts/docker-workspace-volume-provisioning.ts`, `docker-daemon-proxy/docker-workspace-mount-requests.ts`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`

**Background:** the name of the Docker workspace volume must appear in no reply. `provisioningFailureReply` replaces it only when `objects.dockerWorkspaceVolume()` is set. The first lookup of the volume runs before it is recorded, so a daemon error that quotes the name reaches the client and the log.

## Steps

- [ ] Add this test after "a volume of the reserved name with other options is refused":

```ts
test("a failed first lookup of the Docker workspace volume names the workspace directory instead of the volume", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  fixture.daemon.failLookup(`/volumes/${VOLUME}`, 500, { message: `get ${VOLUME}: broken` });
  const reply = await createBinding(fixture, "app", fixture.workspace);
  assert.equal(reply.status, 500, reply.text);
  assert.equal(reply.text.includes(VOLUME), false, reply.text);
  assert.ok(messageOf(reply).includes(`get ${fixture.workspace}: broken`), reply.text);
});
```

- [ ] Run `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`. The new test fails, because the reply contains the volume name.
- [ ] In `docker-workspace-volume.ts`, add above `dockerWorkspaceVolumeName`:

```ts
/** The volume that stands for this workspace directory, whether or not it exists yet. */
export function dockerWorkspaceVolumeFor(
  agentId: AgentId,
  workspaceDirectory: AbsolutePath,
): DockerWorkspaceVolume {
  return { name: dockerWorkspaceVolumeName(agentId), workspaceDirectory };
}
```

- [ ] In `ensureDockerWorkspaceVolume` (`docker-workspace-volume-provisioning.ts`), build the volume with it, and import it instead of `dockerWorkspaceVolumeName`:

```ts
const volume = dockerWorkspaceVolumeFor(objects.agentId, identity.realPath);
```

  Keep the `DockerWorkspaceVolume` type import; other functions in the file use it.
- [ ] In `docker-workspace-mount-requests.ts`, import `dockerWorkspaceVolumeFor` from `../docker-workspace-mounts/docker-workspace-volume.ts` and replace `provisioningFailureReply`:

```ts
/** Hides the volume by its derived name, because the failure can precede recording it. */
function provisioningFailureReply(error: unknown, context: DockerProxyContext): ProxyErrorReply {
  const described = `nono-paseo: could not prepare the Docker workspace mount: ${describeError(error)}`;
  const identity = context.objects.workspaceDirectoryIdentity();
  const message =
    identity === null
      ? described
      : redactVolumeText(
          described,
          dockerWorkspaceVolumeFor(context.objects.agentId, identity.realPath),
        );
  context.logger.warn(message);
  return { kind: "error", status: 500, message };
}
```

  Without an identity the volume is never looked up, so the message cannot name it.
- [ ] Run the test file again. Every test passes.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0.
- [ ] Commit the changed files:

```text
Hide the Docker workspace volume in early mount failures (#24)
```
