# Task 4: Mount tests

**Objective:** Cover the permission reset on reopening and source symlinks inside the workspace, and clarify two test names (F2, F3, F7).

**Dependencies:** none. No production code changes.

**Files** (under `test/runtime-security/docker-access/`)

- Modify: `docker-access.test.ts`, `docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`, `request-policy/docker-workspace-mount-policy.test.ts`

## Steps

- [ ] In `docker-access.test.ts`, add after "an agent whose workspace directory nono does not grant opens with Docker access and its host bind mounts are refused with the reason":

```ts
test("an agent opened again may not mount its workspace directory until nono is asked again", async (t) => {
  const { fixture, access } = await openWithWorkspaceMount(t);
  const socketPath = await openAgent(access);
  assert.ok(socketPath !== null);
  const proxy = { socketPath } as DockerDaemonProxy;
  const workspace = await realpath(fixture.workspace);
  const body = JSON.stringify({ Image: "alpine", HostConfig: { Binds: [`${workspace}:/w`] } });
  const reply = await send({ proxy }, "POST", "/v1.56/containers/create?name=again", body);
  assert.equal(reply.status, 403, reply.text);
  assert.match(messageOf(reply), /permission has not been checked yet/);
});
```

- [ ] Run `node --test test/runtime-security/docker-access/docker-access.test.ts`. It passes, because the behaviour exists.
- [ ] Prove that the test protects it: comment out `objects.resetMountPermission();` in `openAgent` (`src/runtime-security/docker-access/docker-access.ts`) and run the file again. The new test fails with status 201. Restore the line; `git diff src` then prints nothing for that file.
- [ ] In `docker-workspace-mount-proxy.test.ts`, add after the test about parent segments that stay inside the workspace directory:

```ts
test("a host bind mount of a symlink that stays inside the workspace directory mounts the directory it leads to", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  await mkdir(join(fixture.workspace, "data"));
  await symlink(join(fixture.workspace, "data"), join(fixture.workspace, "link"));
  const reply = await createBinding(fixture, "app", `${fixture.workspace}/link`);
  assert.equal(reply.status, 201, reply.text);
  const body = JSON.parse(fixture.daemon.forwarded.at(-1)!.body);
  assert.equal(body.HostConfig.Mounts[0].VolumeOptions.Subpath, "data");
});
```

- [ ] Run `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`. It passes.
- [ ] In `docker-workspace-mount-policy.test.ts`, rename "a missing source in a Mounts bind that does not ask for it to be created is refused and names the path" to:

```text
a Mounts bind with a missing source is refused and names the path unless it sets CreateMountpoint
```

- [ ] In the same file, rename "shared and slave propagation, unknown options, and ro with rw are refused" and put the comment above it:

```ts
// `shared` and `slave` are Docker's mount propagation modes: they pass mounts made later on one
// side of the bind on to the other.
test("bind options that share later mounts between host and container, unknown options, and ro with rw are refused", () => {
```

- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0.
- [ ] Commit the changed files:

```text
Cover reopened agents and inside symlinks in mount tests (#24)
```
