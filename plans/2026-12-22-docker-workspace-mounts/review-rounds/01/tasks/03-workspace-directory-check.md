# Task 3: Workspace directory check

**Objective:** Return one accurate refusal reason when the workspace directory may not be opened, and make the proxy's refusal explicit (F1, F5, F8, F13, F14).

**Dependencies:** none beyond the current branch; run after tasks 1 and 2.

**Files** (under `src/runtime-security/docker-access/` unless stated)

- Modify: `docker-workspace-mounts/workspace-directory-check.ts`, `docker-workspace-mounts/workspace-directory-identity.ts`, `docker-workspace-mounts/resolve-host-bind-sources.ts`
- Modify: `docker-daemon-proxy/docker-workspace-mount-requests.ts`, `docker-daemon-proxy/docker-request-decision.ts`
- Modify: `plans/2026-12-22-docker-workspace-mounts/spec.md`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`

**Background:** the Docker workspace volume stays bound to the directory it was created for. When the agent is later opened with another directory, requests that open the volume stay refused by decision. Today's message wrongly says the directory was moved or replaced. The volume must not be recreated.

## Steps

- [ ] Add this test to `docker-workspace-mount-proxy.test.ts`:

```ts
test("an agent opened with another workspace directory than its Docker workspace volume is bound to is refused with both paths", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  assert.equal((await createBinding(fixture, "app", fixture.workspace)).status, 201);
  await mkdir(join(fixture.root, "other"));
  const other = await resolveDirectoryPath(join(fixture.root, "other"), "workspace directory");
  await fixture.resources.recordWorkspaceDirectory(await readWorkspaceDirectoryIdentity(other), {
    allowed: true,
    workspaceDirectory: other,
  });
  const forwardedBefore = fixture.daemon.forwarded.length;
  for (const reply of [
    await createBinding(fixture, "second", other),
    await send(fixture, "POST", "/v1.56/containers/app/start"),
  ]) {
    assert.equal(reply.status, 403, reply.text);
    const message = messageOf(reply);
    assert.ok(message.includes(`opened with the workspace directory "${other}"`), message);
    assert.ok(message.includes(`volume is bound to "${fixture.workspace}"`), message);
  }
  assert.equal(fixture.daemon.forwarded.length, forwardedBefore);
});
```

- [ ] Run `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`. The new test fails, because the message says the directory was moved or replaced.
- [ ] Replace both functions in `workspace-directory-check.ts`:

```ts
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import { isUnchanged } from "./workspace-directory-identity.ts";

/** Whether an agent's workspace directory may still be opened through Docker. */

/**
 * Why Docker may not open the workspace directory, or `null` when it may. It may when the
 * directory of the recorded identity is unchanged and the Docker workspace volume, if there is
 * one, is bound to that same path. No reason suggests reopening the agent, because opening follows
 * a symlink left at that path.
 */
export async function workspaceDirectoryRefusal(
  objects: AgentDockerObjects,
): Promise<string | null> {
  const identity = objects.workspaceDirectoryIdentity();
  if (identity === null) {
    return "the workspace directory could not be identified when the agent was opened";
  }
  const bound = objects.dockerWorkspaceVolume()?.workspaceDirectory ?? identity.realPath;
  if (bound !== identity.realPath) {
    return `the agent was opened with the workspace directory "${identity.realPath}", but its Docker workspace volume is bound to "${bound}"; restore "${bound}" as its workspace directory, or archive the agent`;
  }
  return (await isUnchanged(identity))
    ? null
    : `the workspace directory "${bound}" was moved or replaced since the agent was opened; restore the original directory`;
}
```

- [ ] In `resolve-host-bind-sources.ts`, rename the result kind `"replaced"` to `"refused"` and use the reason:

```ts
const refusal = await workspaceDirectoryRefusal(objects);
if (refusal !== null) return { kind: "refused", source: first, reason: refusal };
```

- [ ] In `docker-workspace-mount-requests.ts`, return an explicit result:

```ts
/** The daemon's answers completed for host bind mounts, or the refusal to send. */
export type HostBindAnswers =
  | { readonly kind: "resolved"; readonly dockerObjects: ResolvedDockerObjects }
  | { readonly kind: "refused"; readonly reply: ProxyErrorReply };
```

  `resolveHostBindAnswers` returns `{ kind: "refused", reply: deniedReply(...) }` or `{ kind: "resolved", dockerObjects: { ... } }`. Place the type with the exported declarations, before the functions. Rename `refuseReplacedWorkspace` to `refuseChangedWorkspace` and end it with:

```ts
const refusal = await workspaceDirectoryRefusal(context.objects);
return refusal === null ? null : deniedReply(deny(refusal, "forbidden"));
```

- [ ] In `decideRequest`, use the result, then replace the later uses of `resolved` with `hostBinds.dockerObjects`:

```ts
const hostBinds = await resolveHostBindAnswers(request, resolution.resolved, context);
if (hostBinds.kind === "refused") return hostBinds.reply;
```

- [ ] In `workspace-directory-identity.ts`, delete the comment "The directory may be gone since it was recorded." above `realPath`.
- [ ] In the test "a relabel option is dropped without SELinux and refused with SELinux or an unreadable daemon answer", check the forwarded body directly after the `plain` create:

```ts
const { HostConfig } = JSON.parse(fixture.daemon.forwarded.at(-1)!.body);
assert.deepEqual(HostConfig.Binds, []);
assert.deepEqual(HostConfig.Mounts, [
  {
    Type: "volume",
    Source: VOLUME,
    Target: "/w",
    ReadOnly: false,
    VolumeOptions: { NoCopy: true },
  },
]);
```

- [ ] In the spec's "Error handling" section, add after the bullet about a failed identity check:

```markdown
- An agent opened with another workspace directory than its Docker workspace volume is bound to is
  refused with both paths. The volume is not recreated.
```

- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0. `grep -rn "canOpenWorkspace\|replacedReason\|refuseReplacedWorkspace" src test` prints nothing.
- [ ] Commit the changed files:

```text
Explain why a changed workspace directory cannot be mounted (#24)
```
