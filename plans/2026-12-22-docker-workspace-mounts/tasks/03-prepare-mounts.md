# Task 3: Check the mount permission when Paseo opens an agent

**Objective:** Resolve the profile scope once each time Paseo opens an agent, use it for profile application and Docker workspace mounts, and record the resulting mount permission.

**Dependencies:** Tasks 1 and 2.

**Consumes:**

```ts
// AgentDockerObjects
resetMountPermission(): void
recordWorkspaceDirectory(identity: WorkspaceDirectoryIdentity | null, permission: MountPermission): Promise<void>
// docker-access/docker-workspace-mounts/mount-permission-check.ts
checkMountPermission(workspaceDirectory: DirectoryPath, nonoCommand: PluginLaunchWrap,
  options: NonoQueryOptions): Promise<{ identity: WorkspaceDirectoryIdentity | null; permission: MountPermission }>
// profile-application/nono-directory-access.ts
interface NonoQueryOptions { signal?: AbortSignal; deadline: number }
```

**Context:** The permission is checked *after* `applyProfile`, because the check needs the nono command and `applyProfile` pulls a missing nono pack. It never prevents the agent from opening. The proxy and `DockerAccess` share one cached `AgentDockerObjects` per agent, so what is recorded here is what the proxy judges with.

**Files:**
- Create: `src/runtime-security/profile-application/profile-scope.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts`
- Modify: `src/runtime-security/docker-access/docker-access.ts`
- Modify: `src/index.server.ts`
- Test: `test/runtime-security/docker-access/docker-access.test.ts`, `test/runtime-security/plugin-entrypoint.test.ts`

**Interfaces produced:**

```ts
// profile-application/profile-scope.ts
resolveProfileScope(request: PluginSessionOpenRequest, context: PluginHookContext): Promise<DirectoryPath>
// ApplyProfileOptions gains: scope?: DirectoryPath
// DockerAccess gains:
prepareMounts(agentId: AgentId, workspaceDirectory: DirectoryPath,
  nonoCommand: PluginLaunchWrap, options: NonoQueryOptions): Promise<void>   // never throws
```

- [ ] **Step 1: Write the failing lifecycle tests**

In `docker-access.test.ts` add these helpers after `createAccess`, with the import `type { PluginLaunchWrap } from "@getpaseo/plugin/server"`:

```ts
/** A nono that answers `why` with `status` and reports no denied paths. */
async function installNono(fixture: Fixture, status: string): Promise<PluginLaunchWrap> {
  const nono = join(fixture.binDirectory, "nono");
  await writeFile(
    nono,
    `#!/bin/sh
if [ "$1" = "why" ]; then printf '{"status":"${status}","access":"read+write"}'; else printf '{"filesystem":{"deny":[]}}'; fi
`,
    { mode: 0o755 },
  );
  const workspace = await realpath(fixture.workspace);
  return [nono, "run", "--silent", "--profile", "nolabs-ai/opencode", "--allow", workspace, "--"];
}

async function prepareMounts(
  access: DockerAccess,
  fixture: Fixture,
  status = "allowed",
): Promise<void> {
  const workspaceDirectory = await resolveDirectoryPath(fixture.workspace, "workspace directory");
  const nonoCommand = await installNono(fixture, status);
  await access.prepareMounts(agentIdFrom("agent-1"), workspaceDirectory, nonoCommand, {
    deadline: hookDeadlineFrom(),
  });
}

async function savedAgentState(fixture: Fixture): Promise<Record<string, unknown>> {
  const key = agentPathKeyFor(agentIdFrom("agent-1"));
  const path = join(fixture.canonicalHome, "nono-paseo", "docker", "agents", `${key}.json`);
  return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
}
```

and append:

```ts
test("preparing an agent's mounts saves its workspace directory identity with its Docker objects", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await openAgent(access);
  await prepareMounts(access, fixture);
  const state = await savedAgentState(fixture);
  const identity = state["workspaceDirectoryIdentity"] as { realPath: string };
  assert.equal(identity.realPath, await realpath(fixture.workspace));
});

test("an agent whose workspace directory nono does not grant opens with Docker access and the reason is reported", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  assert.notEqual(await openAgent(access), null);
  await prepareMounts(access, fixture, "denied");
  assert.ok(
    fixture.warnings.some((message) =>
      message.includes('may not use Docker workspace mounts: nono grants no access'),
    ),
    fixture.warnings.join("\n"),
  );
});
```

In `plugin-entrypoint.test.ts`, change the fake nono in `createFixture` so it answers the two queries:

```ts
  await writeFile(
    join(binDirectory, "nono"),
    `#!/bin/sh
PATH=/usr/bin:/bin
case "$*" in
  why*) printf '{"status":"allowed","access":"read+write"}' ;;
  *"--format manifest"*) printf '{"filesystem":{"deny":[]}}' ;;
  *) printf '%s' '${PROFILE_DESCRIPTION}' ;;
esac
`,
    { mode: 0o755 },
  );
```

and append (add `agentPathKeyFor` to the imports):

```ts
test("opening a supported provider records the identity of its workspace directory", async (t) => {
  const fixture = await createFixture(t);
  const installed = installContribution(t);
  await openThroughContribution(fixture, installed, openRequest(fixture), {
    DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
  });
  const key = agentPathKeyFor(agentIdFrom("agent-1"));
  const path = join(fixture.canonicalHome, "nono-paseo", "docker", "agents", `${key}.json`);
  const state = JSON.parse(await readFile(path, "utf8")) as {
    workspaceDirectoryIdentity: { realPath: string };
  };
  assert.equal(state.workspaceDirectoryIdentity.realPath, await realpath(fixture.workspace));
  await installed.cleanup();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-access.test.ts test/runtime-security/plugin-entrypoint.test.ts`
Expected: FAIL, `access.prepareMounts is not a function`

- [ ] **Step 3: Move scope resolution into its own module**

`profile-application/profile-scope.ts`:

```ts
import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";
import { resolveWorkspaceScope } from "./scope.ts";

/** Resolves the directory a nono profile is applied to from Paseo's request to open an agent. */

/**
 * The attached workspace's directory, or the requested directory for an agent without a
 * workspace. Rejects when the workspace reports no directory or the requested one lies outside it.
 */
export async function resolveProfileScope(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
): Promise<DirectoryPath> {
  const workspaceDirectory = await resolveWorkspaceDirectory(request, context);
  const requestedDirectory = await resolveDirectoryPath(request.cwd, "agent working directory");
  return resolveWorkspaceScope({ workspaceDirectory, requestedDirectory });
}

async function resolveWorkspaceDirectory(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
): Promise<DirectoryPath | null> {
  if (request.workspaceId === null) {
    return null;
  }

  const workspace = await context.paseo.workspaces.ref(request.workspaceId).refresh();
  // The refreshed workspace descriptor names the attached directory `workspaceDirectory`.
  if (typeof workspace?.workspaceDirectory !== "string" || workspace.workspaceDirectory === "") {
    throw new Error(
      `Cannot determine the directory of workspace "${request.workspaceId}". ` +
        "Refresh the workspace or reopen the agent from a valid workspace directory.",
    );
  }
  return resolveDirectoryPath(workspace.workspaceDirectory, "workspace directory");
}
```

In `apply-profile.ts`: delete `resolveWorkspaceDirectory` and the `resolveDirectoryPath` and `resolveWorkspaceScope` imports (keep `type DirectoryPath`), import `resolveProfileScope`, add to `ApplyProfileOptions`:

```ts
  /** The already resolved profile scope; resolved from the request when omitted. */
  readonly scope?: DirectoryPath;
```

and replace the three lines that compute `scope` with:

```ts
  const scope = options.scope ?? (await resolveProfileScope(request, context));
```

- [ ] **Step 4: Add the Docker access method**

In `docker-access.ts` add the imports it does not have yet, and `PluginLaunchWrap` to its type import from `@getpaseo/plugin/server`:

```ts
import { describeError } from "../error-description.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import type { NonoQueryOptions } from "../profile-application/nono-directory-access.ts";
import { checkMountPermission } from "./docker-workspace-mounts/mount-permission-check.ts";
```

Add to the `DockerAccess` interface:

```ts
  /**
   * Checks whether the agent may use Docker workspace mounts and saves its workspace directory
   * identity. Call it after `openAgent` returned access. A refusal is logged with its reason.
   * Creates no volume. Never throws.
   */
  prepareMounts(
    agentId: AgentId,
    workspaceDirectory: DirectoryPath,
    nonoCommand: PluginLaunchWrap,
    options: NonoQueryOptions,
  ): Promise<void>;
```

In `saveAgentFile`, add `objects.resetMountPermission();` before `await objects.saveState();`.

Add inside `createDockerAccess`, after `saveAgentFile`:

```ts
  async function prepareMounts(
    agentId: AgentId,
    workspaceDirectory: DirectoryPath,
    nonoCommand: PluginLaunchWrap,
    options: NonoQueryOptions,
  ): Promise<void> {
    try {
      const files = await loadAgentDockerObjectsFiles();
      const objects = await files.getOrCreate(agentId);
      const { identity, permission } = await checkMountPermission(
        workspaceDirectory,
        nonoCommand,
        options,
      );
      await objects.recordWorkspaceDirectory(identity, permission);
      if (!permission.allowed) warnMountsRefused(agentId, permission.reason);
    } catch (error) {
      warnMountsRefused(agentId, describeError(error));
    }
  }

  function warnMountsRefused(agentId: AgentId, reason: string): void {
    deps.logger.warn(
      `nono-paseo: agent "${agentId}" may not use Docker workspace mounts: ${reason}`,
    );
  }
```

and add `prepareMounts,` to the returned object.

- [ ] **Step 5: Wire the entrypoint**

In `index.server.ts`, import `resolveProfileScope` and replace the `agent.open.before` handler:

```ts
    server.addHook("agent.open.before", async ({ request }, context) => {
      if (!isSupportedProvider(request)) return request;
      const deadline = hookDeadlineFrom();
      const agentId = agentIdFrom(request.agentId);
      const scope = await resolveProfileScope(request, context);
      const docker = await dockerAccess.openAgent(agentId, context, deadline);
      const opening = await applyProfile(request, context, { docker, deadline, scope });
      if (docker !== null && opening.wrap !== undefined) {
        await dockerAccess.prepareMounts(agentId, scope, opening.wrap, {
          signal: context.signal,
          deadline,
        });
      }
      return opening;
    }),
```

- [ ] **Step 6: Verify**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass, including the three tests above

- [ ] **Step 7: Commit**

```bash
git add src test/runtime-security
git commit -m "Check the mount permission when Paseo opens an agent (#24)"
```
