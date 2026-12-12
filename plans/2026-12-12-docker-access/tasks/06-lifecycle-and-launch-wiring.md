# 06 — Wire Docker access into the agent lifecycle and the launch

**Objective:** `agent.open.before` starts (or reuses) the agent's Docker proxy and adds the socket grant and environment to a covered launch together or not at all; the proxy keeps listening until `agent.archive.after` stops it and removes the agent's Docker resources; the first hook of a plugin process starts a background sweep for archived and missing agents; plugin cleanup closes every listener and keeps all resources.

**Branch:** `feature/14-docker-access`.

**Files:**
- Create: `src/runtime-security/container-access/container-access.ts`
- Modify: `src/index.server.ts` (whole file)
- Modify: `src/runtime-security/profile-application/apply-profile.ts` (options parameter, launch input, environment merge)
- Modify: `src/runtime-security/profile-application/nono.ts` (optional socket grant in the launch vector)
- Modify: `src/runtime-security/profile-application/opencode-runtime-directory.ts` (export the Paseo home resolver)
- Create: `test/runtime-security/container-access/container-access.test.ts`

**Interfaces:**
- Consumes: `applyProfile` (extended here), `startDockerProxy` and `DockerProxyHandle` (task 05), `createAgentDockerResourceStore`, `shortAgentHash`, `AgentDockerResourceStore` (task 01), `resolveDockerEndpoint` (task 01), `upstreamJsonRequest`, `describeError` (task 05), `startFakeDockerDaemon` (task 05 test support).
- Produces `[container-access.ts]`:
  - `dockerSocketPathForAgent(paseoHome, agentId)` — `<paseoHome>/nono-paseo/docker/<shortAgentHash(agentId)>.sock`.
  - `agentDockerResourceDirectory(paseoHome)` — `<paseoHome>/nono-paseo/docker/agents`.
  - `interface ContainerAccessDeps { resolvePaseoHome?: () => Promise<string>; env?: NodeJS.ProcessEnv; warn?: (message: string) => void }`.
  - `interface ContainerAccess { openBefore(payload, context); archiveAfter(payload, context); stopAll(); settle() }` and `createContainerAccess(deps?)`.
- Produces `[apply-profile.ts]`: `interface ApplyProfileOptions { readonly dockerProxySocketPath?: string | null }` as a third parameter of `applyProfile`.
- Produces `[nono.ts]`: `BuildNonoLaunchCommandInput.dockerProxySocketPath?: string`.

Lifecycle decisions this task implements (spec, "Lifecycle"):

- There is no `agent.close.after` hook. Closing, refreshing, or a daemon shutdown leaves the proxy
  listening and the resources recorded, so a reopen that races a close never finds its socket
  removed. An idle socket is reachable only by that agent's sandbox.
- `agent.archive.after` (payload `{ agent, archivedAt }`) stops the proxy, then removes the agent's
  containers (`force=1&v=1`), networks, and volumes, in that order. A `404` counts as removed. A
  failed removal is logged and stays recorded; the record file is deleted once nothing is left.
- The first hook of the plugin process starts the sweep in the background and does not wait for it.
  For every agent with a record, the sweep asks `context.paseo.agents.ref(agentId).refresh()`:
  `null` means the agent no longer exists, and a result whose `agent.archivedAt` is set means it is
  archived; both are removed as on archive. If `refresh()` throws, the agent's resources are kept and
  a warning names the agent. `settle()` resolves when the sweep finished; plugin cleanup and tests
  await it.
- A missing or unusable Docker endpoint is logged once per plugin process with the reason from
  `resolveDockerEndpoint`; the launch proceeds without Docker access.

- [ ] **Step 1: Write the failing lifecycle tests**

Create `test/runtime-security/container-access/container-access.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import contribution from "../../../src/index.server.ts";
import { createAgentDockerResourceStore } from "../../../src/runtime-security/container-access/agent-docker-resources.ts";
import {
  agentDockerResourceDirectory,
  createContainerAccess,
  dockerSocketPathForAgent,
  type ContainerAccess,
} from "../../../src/runtime-security/container-access/container-access.ts";
import { applyProfile } from "../../../src/runtime-security/profile-application/apply-profile.ts";
import { withPluginEnvironment } from "../profile-application/plugin-environment.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "./fake-docker-daemon.ts";

const PROFILE_DESCRIPTION = JSON.stringify({ name: "opencode", filesystem: {}, network: {}, workdir: {} });

type AgentState = "live" | "archived" | "missing" | "unreachable";

interface Fixture {
  readonly binDirectory: string;
  readonly paseoHome: string;
  readonly canonicalHome: string;
  readonly workspace: string;
  readonly daemon: FakeDockerDaemon;
  readonly warnings: string[];
}

/**
 * Builds a Paseo home, a workspace, a fake nono, and a fake Docker daemon. The directory lives
 * under /tmp rather than the platform temporary directory because macOS temporary paths are long
 * enough to push the agent's socket path past the unix socket path limit.
 */
async function createFixture(t: TestContext): Promise<Fixture> {
  const parent = join("/tmp", "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "ca-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const binDirectory = join(root, "bin");
  await mkdir(binDirectory);
  await writeFile(join(binDirectory, "nono"), `#!/bin/sh\nPATH=/usr/bin:/bin\nprintf '%s' '${PROFILE_DESCRIPTION}'\n`, { mode: 0o755 });
  const paseoHome = join(root, "home");
  await mkdir(join(paseoHome, "runtime", "opencode"), { recursive: true });
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const daemon = await startFakeDockerDaemon(root);
  t.after(() => daemon.close());
  return { binDirectory, paseoHome, canonicalHome: await realpath(paseoHome), workspace, daemon, warnings: [] };
}

function createAccess(t: TestContext, fixture: Fixture, env?: NodeJS.ProcessEnv): ContainerAccess {
  const access = createContainerAccess({
    resolvePaseoHome: async () => fixture.canonicalHome,
    env: env ?? { DOCKER_HOST: `unix://${fixture.daemon.socketPath}` },
    warn: (message) => fixture.warnings.push(message),
  });
  t.after(async () => {
    await access.stopAll();
    await access.settle();
  });
  return access;
}

function hookContext(agents: Readonly<Record<string, AgentState>> = {}): PluginHookContext {
  const refresh = async (agentId: string): Promise<unknown> => {
    const state = agents[agentId] ?? "live";
    if (state === "unreachable") throw new Error("Paseo did not answer");
    if (state === "missing") return null;
    return { agent: { id: agentId, archivedAt: state === "archived" ? "2026-12-12T00:00:00Z" : null } };
  };
  return {
    signal: new AbortController().signal,
    paseo: {
      agents: { ref: (agentId: string) => ({ refresh: () => refresh(agentId) }) },
      workspaces: { ref: () => ({ refresh: async () => null }) },
    } as unknown as PluginHookContext["paseo"],
  };
}

function openRequest(fixture: Fixture, overrides: Partial<PluginSessionOpenRequest> = {}): PluginSessionOpenRequest {
  return {
    agentId: "agent-1",
    workspaceId: null,
    provider: "opencode",
    cwd: fixture.workspace,
    reason: "create",
    purpose: "interactive",
    title: null,
    background: false,
    labels: {},
    metadata: {},
    tools: [],
    env: {},
    mcpServers: {},
    ...overrides,
  };
}

function inPluginEnvironment<T>(fixture: Fixture, operation: () => Promise<T>): Promise<T> {
  return withPluginEnvironment({ PATH: fixture.binDirectory, PASEO_HOME: fixture.paseoHome }, operation);
}

function openAgent(fixture: Fixture, access: ContainerAccess, request = openRequest(fixture), context = hookContext()) {
  return inPluginEnvironment(fixture, () => access.openBefore({ request }, context));
}

function archiveAgent(access: ContainerAccess, agentId: string, context = hookContext()): Promise<void> {
  return access.archiveAfter({ agent: { id: agentId }, archivedAt: "2026-12-12T00:00:00Z" } as never, context);
}

function socketArgument(wrap: readonly string[] | undefined): string | undefined {
  const index = wrap?.indexOf("--allow-unix-socket") ?? -1;
  return index === -1 ? undefined : wrap?.[index + 1];
}

function pingStatus(socketPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method: "GET", path: "/_ping", agent: false }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end();
  });
}

async function seedResources(fixture: Fixture, agentId: string): Promise<void> {
  const resources = await createAgentDockerResourceStore(agentDockerResourceDirectory(fixture.canonicalHome)).load(agentId);
  await resources.addContainer(`container-of-${agentId}`);
  await resources.addNetwork(`network-of-${agentId}`);
  await resources.addVolume(`volume-of-${agentId}`);
}

async function recordedResources(fixture: Fixture, agentId: string): Promise<string[][]> {
  const resources = await createAgentDockerResourceStore(agentDockerResourceDirectory(fixture.canonicalHome)).load(agentId);
  return [resources.containers(), resources.networks(), resources.volumes()];
}

function removals(fixture: Fixture): string[] {
  return fixture.daemon.received.filter((entry) => entry.method === "DELETE").map((entry) => entry.path);
}

test("a covered launch gains the Docker socket grant and environment together", async (t) => {
  const fixture = await createFixture(t);
  const result = await openAgent(fixture, createAccess(t, fixture));
  const socketPath = socketArgument(result.wrap);
  assert.equal(socketPath, dockerSocketPathForAgent(fixture.canonicalHome, "agent-1"));
  assert.deepEqual(result.env, {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    DOCKER_BUILDKIT: "0",
  });
  assert.equal(await pingStatus(socketPath ?? ""), 200);
});

test("the Docker proxy socket lies under the Paseo home and outside the agent's workspace", async (t) => {
  const fixture = await createFixture(t);
  const socketPath = socketArgument((await openAgent(fixture, createAccess(t, fixture))).wrap) ?? "";
  assert.ok(socketPath.startsWith(join(fixture.canonicalHome, "nono-paseo", "docker") + "/"));
  assert.ok(!socketPath.startsWith(await realpath(fixture.workspace)));
});

test("a covered launch without a usable Docker daemon is unchanged and the reason is reported once", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture, { DOCKER_HOST: "tcp://127.0.0.1:2375" });
  const request = openRequest(fixture);
  const withoutDocker = await inPluginEnvironment(fixture, () => applyProfile(request, hookContext()));
  assert.deepEqual(await openAgent(fixture, access, request), withoutDocker);
  await openAgent(fixture, access, openRequest(fixture, { agentId: "agent-2" }));
  assert.equal(fixture.warnings.filter((message) => message.includes("DOCKER_HOST uses tcp://")).length, 1);
});

test("reopening an agent reuses its socket and the listening proxy", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const first = socketArgument((await openAgent(fixture, access)).wrap);
  const second = socketArgument((await openAgent(fixture, access, openRequest(fixture, { reason: "resume" }))).wrap);
  assert.equal(second, first);
  assert.equal(await pingStatus(second ?? ""), 200);
});

test("a stale socket file at the agent's socket path is replaced", async (t) => {
  const fixture = await createFixture(t);
  const socketPath = dockerSocketPathForAgent(fixture.canonicalHome, "agent-1");
  await mkdir(join(fixture.canonicalHome, "nono-paseo", "docker"), { recursive: true });
  await writeFile(socketPath, "stale");
  await openAgent(fixture, createAccess(t, fixture));
  assert.equal(await pingStatus(socketPath), 200);
});

test("the plugin reacts only to openings and archiving, so closing an agent keeps its proxy and resources", async () => {
  const hooks: string[] = [];
  const server = {
    addHook: (name: string) => {
      hooks.push(name);
      return () => undefined;
    },
  };
  const cleanup = contribution(server as never);
  assert.deepEqual(hooks, ["agent.open.before", "agent.archive.after"]);
  if (typeof cleanup === "function") await cleanup();
});

test("plugin cleanup closes every proxy and keeps the agents' resources", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await seedResources(fixture, "agent-1");
  const socketPath = socketArgument((await openAgent(fixture, access)).wrap) ?? "";
  await access.stopAll();
  await assert.rejects(pingStatus(socketPath));
  assert.deepEqual(await recordedResources(fixture, "agent-1"), [["container-of-agent-1"], ["network-of-agent-1"], ["volume-of-agent-1"]]);
  assert.deepEqual(removals(fixture), []);
});

test("archiving an agent stops its proxy and removes its containers, then networks, then volumes", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await seedResources(fixture, "agent-1");
  const socketPath = socketArgument((await openAgent(fixture, access)).wrap) ?? "";
  await archiveAgent(access, "agent-1");
  await assert.rejects(pingStatus(socketPath));
  assert.deepEqual(removals(fixture), [
    "/containers/container-of-agent-1?force=1&v=1",
    "/networks/network-of-agent-1",
    "/volumes/volume-of-agent-1",
  ]);
  assert.deepEqual(await createAgentDockerResourceStore(agentDockerResourceDirectory(fixture.canonicalHome)).listAgentIds(), []);
});

test("a resource the daemon refuses to remove on archive stays recorded for the next plugin start", async (t) => {
  const fixture = await createFixture(t);
  fixture.daemon.volumeRemoveStatus = 409;
  await seedResources(fixture, "agent-1");
  await archiveAgent(createAccess(t, fixture), "agent-1");
  assert.deepEqual(await recordedResources(fixture, "agent-1"), [[], [], ["volume-of-agent-1"]]);
  assert.ok(fixture.warnings.some((message) => message.includes("/volumes/volume-of-agent-1")));
});

test("the plugin-start sweep removes resources of archived and missing agents and keeps live ones", async (t) => {
  const fixture = await createFixture(t);
  for (const agentId of ["agent-archived", "agent-missing", "agent-live"]) await seedResources(fixture, agentId);
  const access = createAccess(t, fixture);
  const context = hookContext({ "agent-archived": "archived", "agent-missing": "missing", "agent-live": "live" });
  await openAgent(fixture, access, openRequest(fixture, { agentId: "agent-other", provider: "claude-code" }), context);
  await access.settle();
  assert.deepEqual(removals(fixture).filter((path) => path.startsWith("/containers/")).sort(), [
    "/containers/container-of-agent-archived?force=1&v=1",
    "/containers/container-of-agent-missing?force=1&v=1",
  ]);
  assert.deepEqual(await recordedResources(fixture, "agent-live"), [["container-of-agent-live"], ["network-of-agent-live"], ["volume-of-agent-live"]]);
});

test("an agent Paseo cannot report on keeps its resources during the sweep", async (t) => {
  const fixture = await createFixture(t);
  await seedResources(fixture, "agent-1");
  const access = createAccess(t, fixture);
  await openAgent(fixture, access, openRequest(fixture, { agentId: "agent-other", provider: "claude-code" }), hookContext({ "agent-1": "unreachable" }));
  await access.settle();
  assert.deepEqual(removals(fixture), []);
  assert.ok(fixture.warnings.some((message) => message.includes('"agent-1"')));
});

test("an agent of another provider opens unchanged and gets no Docker proxy", async (t) => {
  const fixture = await createFixture(t);
  const request = openRequest(fixture, { provider: "claude-code" });
  assert.deepEqual(await openAgent(fixture, createAccess(t, fixture), request), request);
  await assert.rejects(pingStatus(dockerSocketPathForAgent(fixture.canonicalHome, "agent-1")));
});
```

The hook registration test runs the real contribution; its `createContainerAccess()` does no I/O
until a hook runs.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/container-access.test.ts`
Expected: FAIL — `container-access.ts` does not exist.

- [ ] **Step 3: Export the Paseo home resolver**

In `src/runtime-security/profile-application/opencode-runtime-directory.ts`, replace the body of
`resolveOpenCodeRuntimeDirectory` and add the exported resolver above it:

```ts
/**
 * Resolves the canonical Paseo home directory from the trusted plugin environment.
 *
 * Reads `PASEO_HOME` only from this process's environment (never from agent-supplied values),
 * requires a nonempty absolute path, and canonicalizes the existing directory. Docker access
 * builds its proxy socket and agent Docker resource directories under this home.
 */
export async function resolvePaseoHomeDirectory(): Promise<DirectoryPath> {
  const paseoHome = readPaseoHome();
  return resolvePaseoHome(paseoHome);
}

/**
 * Resolves the OpenCode runtime directory beneath the Paseo home directory.
 *
 * The home is read only from this trusted plugin process's `PASEO_HOME`; agent launch overrides,
 * workspace data, and metadata are never consulted. The home must be an existing absolute
 * directory, though a symbolic link to one is accepted. The fixed `runtime/opencode` directory
 * beneath the canonical home must already exist and must not redirect elsewhere. This resolver
 * never creates or widens paths. The returned directory is the only added read-only launch grant.
 */
export async function resolveOpenCodeRuntimeDirectory(): Promise<DirectoryPath> {
  const canonicalHome = await resolvePaseoHomeDirectory();
  return resolveRuntimeDirectoryUnderHome(canonicalHome);
}
```

(Delete the old two-line body `const paseoHome = readPaseoHome(); const canonicalHome = await
resolvePaseoHome(paseoHome);` inside `resolveOpenCodeRuntimeDirectory`.)

- [ ] **Step 4: Add the socket grant to the nono launch vector**

In `src/runtime-security/profile-application/nono.ts`:

1. Add to `BuildNonoLaunchCommandInput` after `gitReadDirectories`:

```ts
  /**
   * The per-agent Docker proxy socket path. When present, the launch gains a connect-only
   * `--allow-unix-socket` grant for exactly this socket; omitted or empty means the vector is
   * exactly as without Docker access.
   */
  readonly dockerProxySocketPath?: string;
```

2. In `buildNonoArguments`, destructure `dockerProxySocketPath` and insert its grant before the
closing `"--"`:

```ts
function buildNonoArguments(
  executable: string,
  { scope, openCodeRuntimeDirectory, gitReadDirectories = [], dockerProxySocketPath }: BuildNonoLaunchCommandInput,
): PluginLaunchWrap {
  return [
    executable,
    "run",
    "--silent",
    "--profile",
    OPENCODE_PACK,
    "--workdir",
    scope,
    "--allow",
    scope,
    "--allow",
    "/tmp",
    "--read",
    openCodeRuntimeDirectory,
    ...gitReadDirectories.flatMap((directory) => ["--read", directory]),
    ...(dockerProxySocketPath ? ["--allow-unix-socket", dockerProxySocketPath] : []),
    "--",
  ];
}
```

- [ ] **Step 5: Merge the Docker environment in profile application**

In `src/runtime-security/profile-application/apply-profile.ts`:

1. Add the exported options interface near the top (after `OPENCODE_PROVIDER`):

```ts
/** Optional additions a covered opening may carry. */
export interface ApplyProfileOptions {
  /**
   * The per-agent Docker proxy socket path, when Docker access is listening for this agent.
   * Supplied together with its environment or not at all; `null`/absent leaves the launch
   * vector and environment exactly as without it.
   */
  readonly dockerProxySocketPath?: string | null;
}
```

2. Change the signature and launch construction:

```ts
export async function applyProfile(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
  options: ApplyProfileOptions = {},
): Promise<PluginSessionOpenRequest> {
```

```ts
  const dockerProxySocketPath = options.dockerProxySocketPath ?? undefined;
  const launch = await buildNonoLaunchCommand(
    { scope, openCodeRuntimeDirectory, gitReadDirectories, dockerProxySocketPath },
    { signal: context.signal },
  );
  const dockerEnvironment = dockerEnvironmentForSocket(dockerProxySocketPath ?? null);
```

3. Replace both return paths after the wrap check:

```ts
  if (request.wrap !== undefined) {
    if (!launchWrapsMatch(request.wrap, launch)) {
      throw new Error(
        'The agent already has different launch arguments in "wrap". ' +
          "Close and reopen the agent without the conflicting launch arguments.",
      );
    }
    return { ...request, env: { ...request.env, ...dockerEnvironment } };
  }

  return { ...request, wrap: launch, env: { ...request.env, ...dockerEnvironment } };
```

4. Append the helper and extend the `applyProfile` JSDoc with one sentence:

```ts
function dockerEnvironmentForSocket(
  socketPath: string | null,
): Readonly<Record<string, string>> {
  if (socketPath === null) {
    return {};
  }
  return {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    DOCKER_BUILDKIT: "0",
  };
}
```

JSDoc sentence to add (before "Other providers, and every unrelated request field, pass through
unchanged."): "When a Docker proxy socket is supplied for this agent, the launch also gains a
connect-only grant for that socket and the matching `DOCKER_HOST` environment; without one, the
launch is byte-identical to a profile-only opening."

- [ ] **Step 6: Write the lifecycle orchestration**

Create `src/runtime-security/container-access/container-access.ts`:

```ts
import { join } from "node:path";
import type { PluginHookContext, PluginHookPayload, PluginHookResult, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { applyProfile } from "../profile-application/apply-profile.ts";
import { resolvePaseoHomeDirectory } from "../profile-application/opencode-runtime-directory.ts";
import {
  createAgentDockerResourceStore,
  shortAgentHash,
  type AgentDockerResources,
  type AgentDockerResourceStore,
} from "./agent-docker-resources.ts";
import { resolveDockerEndpoint } from "./docker-endpoint.ts";
import { startDockerProxy, type DockerProxyHandle } from "./proxy.ts";
import { describeError, upstreamJsonRequest } from "./upstream.ts";

const OPENCODE_PROVIDER = "opencode";
/** macOS limits a unix socket path to 104 bytes including the terminator; keep a margin. */
const MAX_SOCKET_PATH_LENGTH = 100;

export interface ContainerAccessDeps {
  /** Resolves the canonical Paseo home; defaults to the trusted plugin environment's `PASEO_HOME`. */
  readonly resolvePaseoHome?: () => Promise<string>;
  /** Environment read for the Docker endpoint; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  /** Receives warnings, already prefixed with `nono-paseo:`; defaults to `console.warn`. */
  readonly warn?: (message: string) => void;
}

/** Docker access across the agent lifecycle for one plugin process. */
export interface ContainerAccess {
  openBefore(
    payload: PluginHookPayload<"agent.open.before">,
    context: PluginHookContext,
  ): Promise<PluginHookResult<"agent.open.before">>;
  archiveAfter(payload: PluginHookPayload<"agent.archive.after">, context: PluginHookContext): Promise<void>;
  /** Closes every proxy listener and keeps all agent Docker resources (plugin cleanup). */
  stopAll(): Promise<void>;
  /** Resolves when the plugin-start sweep, if it was started, has finished. */
  settle(): Promise<void>;
}

interface AccessState {
  readonly env: NodeJS.ProcessEnv;
  readonly resolvePaseoHome: () => Promise<string>;
  readonly warn: (message: string) => void;
  /** Started or starting proxies by agent ID; `null` when the agent opened without Docker access. */
  readonly proxies: Map<string, Promise<DockerProxyHandle | null>>;
  reportedUnavailable: boolean;
  sweep: Promise<void> | null;
  store: AgentDockerResourceStore | null;
}

/** One removal pass: containers first (they use networks and volumes), then networks, then volumes. */
const REMOVAL_ORDER = [
  {
    list: (resources: AgentDockerResources) => resources.containers(),
    path: (id: string) => `/containers/${encodeURIComponent(id)}?force=1&v=1`,
    forget: (resources: AgentDockerResources, id: string) => resources.removeContainer(id),
  },
  {
    list: (resources: AgentDockerResources) => resources.networks(),
    path: (id: string) => `/networks/${encodeURIComponent(id)}`,
    forget: (resources: AgentDockerResources, id: string) => resources.removeNetwork(id),
  },
  {
    list: (resources: AgentDockerResources) => resources.volumes(),
    path: (name: string) => `/volumes/${encodeURIComponent(name)}`,
    forget: (resources: AgentDockerResources, name: string) => resources.removeVolume(name),
  },
] as const;

export function dockerSocketPathForAgent(paseoHome: string, agentId: string): string {
  return join(paseoHome, "nono-paseo", "docker", `${shortAgentHash(agentId)}.sock`);
}

export function agentDockerResourceDirectory(paseoHome: string): string {
  return join(paseoHome, "nono-paseo", "docker", "agents");
}

/**
 * Creates Docker access for one plugin process. Opening a covered agent starts or reuses its
 * proxy; archiving stops it and removes the agent's Docker resources; the first hook starts the
 * sweep for archived and missing agents in the background. Docker access never refuses a launch.
 */
export function createContainerAccess(deps: ContainerAccessDeps = {}): ContainerAccess {
  const state: AccessState = {
    env: deps.env ?? process.env,
    resolvePaseoHome: deps.resolvePaseoHome ?? resolvePaseoHomeDirectory,
    warn: deps.warn ?? ((message) => console.warn(message)),
    proxies: new Map(),
    reportedUnavailable: false,
    sweep: null,
    store: null,
  };
  return {
    openBefore: (payload, context) => openBefore(state, payload.request, context),
    archiveAfter: (payload, context) => archiveAfter(state, payload.agent.id, context),
    stopAll: () => stopAll(state),
    settle: async () => {
      await state.sweep;
    },
  };
}

async function openBefore(
  state: AccessState,
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
): Promise<PluginSessionOpenRequest> {
  startSweep(state, context);
  if (request.provider !== OPENCODE_PROVIDER) return request;
  const socketPath = await ensureProxy(state, request.agentId);
  return applyProfile(request, context, { dockerProxySocketPath: socketPath });
}

async function archiveAfter(state: AccessState, agentId: string, context: PluginHookContext): Promise<void> {
  startSweep(state, context);
  await stopProxy(state, agentId);
  await removeAgentResources(state, agentId);
}

async function ensureProxy(state: AccessState, agentId: string): Promise<string | null> {
  let pending = state.proxies.get(agentId);
  if (pending === undefined) {
    pending = startProxy(state, agentId);
    state.proxies.set(agentId, pending);
  }
  const handle = await pending;
  if (handle === null && state.proxies.get(agentId) === pending) state.proxies.delete(agentId);
  return handle?.socketPath ?? null;
}

async function startProxy(state: AccessState, agentId: string): Promise<DockerProxyHandle | null> {
  const upstreamSocketPath = await availableUpstream(state);
  if (upstreamSocketPath === null) return null;
  try {
    const paseoHome = await state.resolvePaseoHome();
    const socketPath = dockerSocketPathForAgent(paseoHome, agentId);
    if (socketPath.length > MAX_SOCKET_PATH_LENGTH) {
      state.warn(`nono-paseo: Docker proxy socket path ${socketPath} exceeds ${MAX_SOCKET_PATH_LENGTH} characters; agent "${agentId}" opens without Docker access`);
      return null;
    }
    const resources = await storeFor(state, paseoHome).load(agentId);
    return await startDockerProxy({ socketPath, upstreamSocketPath, resources, onWarning: state.warn });
  } catch (error) {
    state.warn(`nono-paseo: Docker proxy for agent "${agentId}" could not start (${describeError(error)}); opening without Docker access`);
    return null;
  }
}

/** The usable daemon socket, or `null`; the reason for `null` is reported once per process. */
async function availableUpstream(state: AccessState): Promise<string | null> {
  const endpoint = await resolveDockerEndpoint(state.env);
  if (endpoint.available) return endpoint.socketPath;
  if (!state.reportedUnavailable) {
    state.reportedUnavailable = true;
    state.warn(`nono-paseo: ${endpoint.reason}; covered agents open without Docker access`);
  }
  return null;
}

async function stopProxy(state: AccessState, agentId: string): Promise<void> {
  const pending = state.proxies.get(agentId);
  state.proxies.delete(agentId);
  const handle = await pending;
  await handle?.close();
}

async function stopAll(state: AccessState): Promise<void> {
  await Promise.all([...state.proxies.keys()].map((agentId) => stopProxy(state, agentId)));
}

/** Removes the agent's recorded resources in `REMOVAL_ORDER`; deletes the record once nothing is left. */
async function removeAgentResources(state: AccessState, agentId: string): Promise<void> {
  const upstreamSocketPath = await availableUpstream(state);
  if (upstreamSocketPath === null) return;
  const store = storeFor(state, await state.resolvePaseoHome());
  const resources = await store.load(agentId);
  for (const kind of REMOVAL_ORDER) {
    for (const id of kind.list(resources)) {
      if (await removeFromDaemon(state, upstreamSocketPath, kind.path(id))) await kind.forget(resources, id);
    }
  }
  if (resources.containers().length + resources.networks().length + resources.volumes().length === 0) {
    await store.delete(agentId);
  }
}

async function removeFromDaemon(state: AccessState, socketPath: string, path: string): Promise<boolean> {
  const result = await upstreamJsonRequest(socketPath, "DELETE", path);
  if (result.reachable && (result.status < 300 || result.status === 404)) return true;
  const cause = result.reachable ? `status ${result.status}` : result.reason;
  state.warn(`nono-paseo: removing Docker resource ${path} failed (${cause}); it stays recorded for the next plugin start`);
  return false;
}

/** Starts the plugin-start sweep once per process, in the background. */
function startSweep(state: AccessState, context: PluginHookContext): void {
  state.sweep ??= sweep(state, context).catch((error: unknown) => {
    state.warn(`nono-paseo: Docker resource sweep failed: ${describeError(error)}`);
  });
}

async function sweep(state: AccessState, context: PluginHookContext): Promise<void> {
  const agentIds = await storeFor(state, await state.resolvePaseoHome()).listAgentIds();
  for (const agentId of agentIds) {
    if (await isArchivedOrMissing(state, agentId, context)) await removeAgentResources(state, agentId);
  }
}

async function isArchivedOrMissing(state: AccessState, agentId: string, context: PluginHookContext): Promise<boolean> {
  try {
    const result = await context.paseo.agents.ref(agentId).refresh();
    return result === null || Boolean(result.agent.archivedAt);
  } catch (error) {
    state.warn(`nono-paseo: could not check agent "${agentId}" for Docker resource cleanup (${describeError(error)}); keeping its resources`);
    return false;
  }
}

function storeFor(state: AccessState, paseoHome: string): AgentDockerResourceStore {
  state.store ??= createAgentDockerResourceStore(agentDockerResourceDirectory(paseoHome), state.warn);
  return state.store;
}
```

Notes for the implementer:

- `ensureProxy` stores the start promise before awaiting it, so two openings of the same agent at
  once share one proxy. A start that produced no proxy is forgotten, so the next opening retries
  (for example after Docker Desktop started).
- `isArchivedOrMissing` relies on `refresh()` resolving to `null` for an agent Paseo no longer
  knows. Before writing it, read the `refresh()` declaration and documentation in the installed
  `@getpaseo/client` package. If an unknown agent rejects with a not-found error instead, treat that
  error as missing and keep treating every other error as "keep the resources"; add a test case for
  the not-found error.
- The sweep keeps using `context.paseo` after the hook that supplied it returned. Before writing
  it, confirm in the `@getpaseo/plugin` documentation that a hook context's `paseo` API stays usable
  after the hook returns. If it does not, await the sweep inside `openBefore` and `archiveAfter`
  instead of starting it in the background, and say so in the commit message body.

- [ ] **Step 7: Register the hooks in the server entrypoint**

Replace `src/index.server.ts` entirely:

```ts
import type { PluginServerContribution } from "@getpaseo/plugin/server";
import { createContainerAccess } from "./runtime-security/container-access/container-access.ts";

/**
 * Paseo server contribution that routes covered OpenCode openings through nono and gives each
 * covered agent its Docker proxy. There is deliberately no close hook: a proxy listens until its
 * agent is archived. The returned cleanup unregisters both hooks, closes every proxy listener, and
 * waits for the plugin-start sweep; agent Docker resources are kept.
 */
const contribution: PluginServerContribution = (server) => {
  const containerAccess = createContainerAccess();
  const removeHooks = [
    server.addHook("agent.open.before", (payload, context) => containerAccess.openBefore(payload, context)),
    server.addHook("agent.archive.after", (payload, context) => containerAccess.archiveAfter(payload, context)),
  ];
  return async () => {
    for (const removeHook of removeHooks) removeHook();
    await containerAccess.stopAll();
    await containerAccess.settle();
  };
};

export default contribution;
```

- [ ] **Step 8: Run the focused tests, the full unit suite, and typecheck**

Run: `node --test test/runtime-security/container-access/container-access.test.ts`
Expected: PASS (12 tests).

Run: `pnpm test`
Expected: PASS. Existing profile application tests are unchanged, because `applyProfile` without a
socket path returns exactly the previous request.

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 9: Audit long and exported changed code**

Run: `awk 'FNR==1{start=0} /^(export )?(async )?function |^(export )?const [a-zA-Z]+: RouteRule = /{name=$0; start=FNR} /^}/{ if (start && FNR-start+1 > 40) print FILENAME": "FNR-start+1" lines: "name; start=0 }' src/runtime-security/container-access/*.ts src/runtime-security/profile-application/*.ts`

For every function body the command lists, and for every changed exported declaration of this
feature, `docs/CODING_GUIDELINES.md` requires a stated correction or a concrete reason to keep it.
Record them in the commit message body. Expected entry: `createAgentDockerResources`
(`agent-docker-resources.ts`, task 01) returns one object literal with a one-line method per record
operation; splitting it would separate the methods from the state they close over. Any other listed
function is split along its documented steps instead.

- [ ] **Step 10: Commit**

```bash
git add src/index.server.ts src/runtime-security/container-access/container-access.ts src/runtime-security/profile-application/apply-profile.ts src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/opencode-runtime-directory.ts test/runtime-security/container-access/container-access.test.ts
git commit -m "feat: wire Docker access into the agent lifecycle and launch"
```
