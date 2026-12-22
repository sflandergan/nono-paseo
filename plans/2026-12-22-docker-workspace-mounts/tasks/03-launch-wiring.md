# Task 3: Determine availability at each launch

**Objective:** Resolve the workspace scope once per launch, hand it to Docker access and profile application, and record the determined availability.

**Dependencies:** Tasks 1 and 2.

**Consumes:**

```ts
// AgentDockerObjects
beginLaunch(): void
recordWorkspaceDirectory(identity: WorkspaceDirectoryIdentity | null, unavailableReason: string | null): Promise<void>
// docker-access/docker-workspace-mounts/launch-workspace-mount-availability.ts
interface LaunchWorkspaceDirectory { workspaceDirectory: DirectoryPath; launch: PluginLaunchWrap }
determineLaunchWorkspaceMounts(launchDirectory: LaunchWorkspaceDirectory,
  options: { signal?: AbortSignal; deadline: number }):
  Promise<{ identity: WorkspaceDirectoryIdentity | null; unavailableReason: string | null }>
```

**Context:** Availability is determined *after* `applyProfile`, because it needs the launch command and `applyProfile` pulls a missing nono pack. It never refuses a launch. The proxy and `DockerAccess` share one cached `AgentDockerObjects` per agent, so what is recorded here is what the proxy judges with.

**Files:**
- Create: `src/runtime-security/profile-application/launch-scope.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts`
- Modify: `src/runtime-security/docker-access/docker-access.ts`
- Modify: `src/index.server.ts`
- Test: `test/runtime-security/docker-access/docker-access.test.ts`, `test/runtime-security/plugin-entrypoint.test.ts`

**Interfaces produced:**

```ts
// profile-application/launch-scope.ts
resolveLaunchScope(request: PluginSessionOpenRequest, context: PluginHookContext): Promise<DirectoryPath>
// ApplyProfileOptions gains: scope?: DirectoryPath
// DockerAccess gains:
determineWorkspaceMounts(agentId: AgentId, launch: LaunchWorkspaceDirectory,
  context: PluginHookContext, deadline: number): Promise<void>   // never throws
```

- [ ] **Step 1: Write the failing lifecycle tests**

In `docker-access.test.ts` add these helpers after `createAccess`, with the imports `type { PluginLaunchWrap } from "@getpaseo/plugin/server"`:

```ts
/** A nono that answers `why` with `status` and reports no denied paths. */
async function installNono(fixture: Fixture, status: string): Promise<PluginLaunchWrap> {
  const nono = join(fixture.binDirectory, "nono");
  await writeFile(
    nono,
    `#!/bin/sh
if [ "$1" = "why" ]; then printf '{"status":"${status}"}'; else printf '{"filesystem":{"deny":[]}}'; fi
`,
    { mode: 0o755 },
  );
  const workspace = await realpath(fixture.workspace);
  return [nono, "run", "--silent", "--profile", "nolabs-ai/opencode", "--allow", workspace, "--"];
}

async function determineWorkspaceMounts(
  access: DockerAccess,
  fixture: Fixture,
  status = "allowed",
): Promise<void> {
  const workspaceDirectory = await resolveDirectoryPath(fixture.workspace, "workspace directory");
  const launch = await installNono(fixture, status);
  await access.determineWorkspaceMounts(
    agentIdFrom("agent-1"),
    { workspaceDirectory, launch },
    hookContext(),
    hookDeadlineFrom(),
  );
}

async function savedAgentState(fixture: Fixture): Promise<Record<string, unknown>> {
  const key = agentPathKeyFor(agentIdFrom("agent-1"));
  const path = join(fixture.canonicalHome, "nono-paseo", "docker", "agents", `${key}.json`);
  return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
}
```

and append:

```ts
test("each launch saves the workspace directory identity with the agent's Docker objects", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await openAgent(access);
  await determineWorkspaceMounts(access, fixture);
  const state = await savedAgentState(fixture);
  const identity = state["workspaceDirectoryIdentity"] as { realPath: string };
  assert.equal(identity.realPath, await realpath(fixture.workspace));
  assert.equal(
    fixture.warnings.some((message) => message.includes("Docker workspace mounts")),
    false,
  );
});

test("an agent whose workspace directory nono does not grant opens with Docker access and the reason is reported", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  assert.notEqual(await openAgent(access), null);
  await determineWorkspaceMounts(access, fixture, "denied");
  assert.ok(
    fixture.warnings.some((message) =>
      message.startsWith(
        'nono-paseo: Docker workspace mounts are unavailable for agent "agent-1": nono does not grant',
      ),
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
  why*) printf '{"status":"allowed"}' ;;
  *"--format manifest"*) printf '{"filesystem":{"deny":[]}}' ;;
  *) printf '%s' '${PROFILE_DESCRIPTION}' ;;
esac
`,
    { mode: 0o755 },
  );
```

and append (add `agentPathKeyFor` to the imports):

```ts
test("opening a supported provider records the identity of the directory the launch is scoped to", async (t) => {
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
Expected: FAIL, `access.determineWorkspaceMounts is not a function`

- [ ] **Step 3: Move scope resolution into its own module**

`profile-application/launch-scope.ts`:

```ts
import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";
import { resolveWorkspaceScope } from "./scope.ts";

/** Resolves the directory scope of one launch from its opening request. */

/**
 * The attached workspace's directory, or the requested directory for an agent without a
 * workspace. Rejects when the workspace reports no directory or the requested one lies outside it.
 */
export async function resolveLaunchScope(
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

In `apply-profile.ts`: delete `resolveWorkspaceDirectory` and the `resolveDirectoryPath` and `resolveWorkspaceScope` imports (keep `type DirectoryPath`), import `resolveLaunchScope`, add to `ApplyProfileOptions`:

```ts
  /** The launch's already resolved workspace scope; resolved from the request when omitted. */
  readonly scope?: DirectoryPath;
```

and replace the three lines that compute `scope` with:

```ts
  const scope = options.scope ?? (await resolveLaunchScope(request, context));
```

- [ ] **Step 4: Add the Docker access method**

In `docker-access.ts` add the imports:

```ts
import { describeError } from "../error-description.ts";
import {
  determineLaunchWorkspaceMounts,
  type LaunchWorkspaceDirectory,
} from "./docker-workspace-mounts/launch-workspace-mount-availability.ts";
```

Add to the `DockerAccess` interface:

```ts
  /**
   * Determines whether this launch's agent may use Docker workspace mounts and saves its workspace
   * directory identity. Call it after `openAgent` returned access. An unavailable result is
   * reported with its reason. Never throws.
   */
  determineWorkspaceMounts(
    agentId: AgentId,
    launch: LaunchWorkspaceDirectory,
    context: PluginHookContext,
    deadline: number,
  ): Promise<void>;
```

In `saveAgentFile`, add `objects.beginLaunch();` before `await objects.saveState();`.

Add inside `createDockerAccess`, after `saveAgentFile`:

```ts
  async function determineWorkspaceMounts(
    agentId: AgentId,
    launch: LaunchWorkspaceDirectory,
    context: PluginHookContext,
    deadline: number,
  ): Promise<void> {
    try {
      const files = await loadAgentDockerObjectsFiles();
      const objects = await files.getOrCreate(agentId);
      const { identity, unavailableReason } = await determineLaunchWorkspaceMounts(launch, {
        signal: context.signal,
        deadline,
      });
      await objects.recordWorkspaceDirectory(identity, unavailableReason);
      if (unavailableReason !== null) {
        deps.logger.warn(
          `nono-paseo: Docker workspace mounts are unavailable for agent "${agentId}": ${unavailableReason}`,
        );
      }
    } catch (error) {
      deps.logger.warn(
        `nono-paseo: Docker workspace mounts are unavailable for agent "${agentId}": ${describeError(error)}`,
      );
    }
  }
```

and add `determineWorkspaceMounts,` to the returned object.

- [ ] **Step 5: Wire the entrypoint**

In `index.server.ts`, import `resolveLaunchScope` and replace the `agent.open.before` handler:

```ts
    server.addHook("agent.open.before", async ({ request }, context) => {
      if (!isSupportedProvider(request)) return request;
      const deadline = hookDeadlineFrom();
      const agentId = agentIdFrom(request.agentId);
      const scope = await resolveLaunchScope(request, context);
      const docker = await dockerAccess.openAgent(agentId, context, deadline);
      const opening = await applyProfile(request, context, { docker, deadline, scope });
      if (docker !== null && opening.wrap !== undefined) {
        await dockerAccess.determineWorkspaceMounts(
          agentId,
          { workspaceDirectory: scope, launch: opening.wrap },
          context,
          deadline,
        );
      }
      return opening;
    }),
```

- [ ] **Step 6: Verify**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass, including the four tests above

- [ ] **Step 7: Commit**

```bash
git add src test/runtime-security
git commit -m "Determine Docker workspace mounts at each launch (#24)"
```
