# 06 — Wire Docker access into lifecycle and launch

**Objective:** `agent.open.before`, `agent.close.after`, and `agent.archive.after` hooks drive the Docker proxy lifecycle (including the plugin-start sweep and plugin cleanup), and covered launches gain the socket grant and environment together or not at all.

**Branch:** `feature/14-docker-access`.

**Files:**
- Create: `src/runtime-security/container-access/container-access.ts`
- Modify: `src/index.server.ts` (whole file)
- Modify: `src/runtime-security/profile-application/apply-profile.ts` (options parameter, launch input, env merge)
- Modify: `src/runtime-security/profile-application/nono.ts` (optional socket grant in the launch vector)
- Modify: `src/runtime-security/profile-application/opencode-runtime-directory.ts` (export the home resolver)
- Create: `test/runtime-security/container-access/container-access.test.ts`

**Interfaces:**
- Consumes: `applyProfile(request, context, options)` (extended here), `startDockerProxy`, `OwnershipStore`, `resolveDockerEndpoint`, `upstreamJsonRequest`, `PINNED_API_VERSION`.
- Produces `[container-access.ts]`:
  - `dockerSocketPathForAgent(paseoHome: string, agentId: string): string` — `<paseoHome>/nono-paseo/docker/<shortAgentHash(agentId)>.sock`.
  - `dockerOwnershipDirectory(paseoHome: string): string` — `<paseoHome>/nono-paseo/docker/ownership`.
  - `interface ContainerAccessDeps { resolvePaseoHome?: () => Promise<string>; env?: NodeJS.ProcessEnv; log?: (level: "warn" | "info", message: string) => void }`
  - `createContainerAccess(deps?: ContainerAccessDeps): ContainerAccess` where `ContainerAccess` has `openBefore(payload, context)`, `closeAfter(payload, context)`, `archiveAfter(payload, context)`, and `stopAll(): Promise<void>`, typed with the SDK's `PluginHookPayload`/`PluginHookResult` generics.
- Produces `[apply-profile.ts]`: `interface ApplyProfileOptions { readonly dockerProxySocketPath?: string | null }` as a third parameter of `applyProfile`; when a socket path is supplied the launch vector gains `--allow-unix-socket <path>` and the returned request env gains `DOCKER_HOST`, `TESTCONTAINERS_RYUK_DISABLED=true`, `DOCKER_BUILDKIT=0`; when absent/null the request and vector are exactly as before.
- Produces `[nono.ts]`: `BuildNonoLaunchCommandInput.dockerProxySocketPath?: string` — when present, `--allow-unix-socket <path>` appears immediately before the closing `--`.

- [ ] **Step 1: Write the failing lifecycle tests**

Create `test/runtime-security/container-access/container-access.test.ts`:

```ts
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import {
  createContainerAccess,
  dockerOwnershipDirectory,
  dockerSocketPathForAgent,
} from "../../../src/runtime-security/container-access/container-access.ts";
import { OwnershipStore } from "../../../src/runtime-security/container-access/ownership.ts";
import { withPluginEnvironment } from "../profile-application/plugin-environment.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");
const usableProfileDescription = JSON.stringify({
  name: "opencode",
  filesystem: {},
  network: {},
  workdir: {},
});
const CONTAINER_ID = "c".repeat(64);
const NETWORK_ID = "b".repeat(64);

interface Fixture {
  readonly root: string;
  readonly binDirectory: string;
  readonly paseoHome: string;
  readonly canonicalHome: string;
  readonly workspace: string;
  readonly canonicalWorkspace: string;
  readonly canonicalRuntimeDirectory: string;
  readonly upstreamSocket: string;
  readonly upstreamRequests: { readonly method: string; readonly url: string }[];
  deleteVolumeStatus: number;
  readonly warnings: string[];
  cleanup(): Promise<void>;
}

async function createFixture(): Promise<Fixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "container-access-"));
  const binDirectory = join(root, "bin");
  await mkdir(binDirectory, { recursive: true });
  const executable = join(binDirectory, "nono");
  const script = [
    "#!/bin/sh",
    "PATH=/usr/bin:/bin",
    `printf '%s' '${usableProfileDescription}'`,
    "exit 0",
  ].join("\n");
  await writeFile(executable, script, { mode: 0o755 });
  await chmod(executable, 0o755);

  const paseoHome = join(root, "paseo-home");
  const runtimeDirectory = join(paseoHome, "runtime", "opencode");
  await mkdir(runtimeDirectory, { recursive: true });
  const workspace = join(root, "workspace");
  await mkdir(workspace, { recursive: true });

  const fixture: Fixture = {
    root,
    binDirectory,
    paseoHome,
    canonicalHome: await realpath(paseoHome),
    workspace,
    canonicalWorkspace: await realpath(workspace),
    canonicalRuntimeDirectory: await realpath(runtimeDirectory),
    upstreamSocket: join(root, "upstream.sock"),
    upstreamRequests: [],
    deleteVolumeStatus: 204,
    warnings: [],
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };

  const server = createServer((req, res) => {
    fixture.upstreamRequests.push({ method: req.method ?? "", url: req.url ?? "" });
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("OK");
      return;
    }
    if (req.method === "DELETE" && (req.url ?? "").includes("/volumes/")) {
      res.writeHead(fixture.deleteVolumeStatus);
      res.end();
      return;
    }
    res.writeHead(204);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(fixture.upstreamSocket, resolve));
  const originalCleanup = fixture.cleanup;
  return {
    ...fixture,
    cleanup: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await originalCleanup();
    },
  };
}

function createAccess(fixture: Fixture, env?: NodeJS.ProcessEnv) {
  return createContainerAccess({
    resolvePaseoHome: async () => fixture.canonicalHome,
    env: env ?? { DOCKER_HOST: `unix://${fixture.upstreamSocket}` },
    log: (_level, message) => fixture.warnings.push(message),
  });
}

function createRequest(
  overrides: Partial<PluginSessionOpenRequest> = {},
): PluginSessionOpenRequest {
  return {
    agentId: "agent-1",
    workspaceId: null,
    provider: "opencode",
    cwd: "/tmp",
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

function createOpenContext(): PluginHookContext {
  return {
    signal: new AbortController().signal,
    paseo: {
      workspaces: {
        ref: () => ({
          refresh: async () => null,
        }),
      },
    } as unknown as PluginHookContext["paseo"],
  };
}

function createSweepContext(archivedByAgentId: Map<string, boolean | null>): PluginHookContext {
  return {
    signal: new AbortController().signal,
    paseo: {
      agents: {
        ref: (agentId: string) => ({
          refresh: async () => {
            const state = archivedByAgentId.get(agentId);
            if (state === null || state === undefined) {
              return null;
            }
            return { agent: { id: agentId, archivedAt: state ? "2026-12-12T00:00:00Z" : null } };
          },
        }),
      },
      workspaces: {
        ref: () => ({ refresh: async () => null }),
      },
    } as unknown as PluginHookContext["paseo"],
  };
}

function argumentAfter(wrap: readonly string[] | undefined, flag: string): string {
  assert.ok(wrap, "expected a launch wrap");
  const index = wrap.indexOf(flag);
  assert.notEqual(index, -1, `expected ${flag} in the launch arguments`);
  return wrap[index + 1] ?? "";
}

async function pingThroughSocket(socketPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ socketPath, method: "GET", path: "/_ping" }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end();
  });
}

async function seedRecord(fixture: Fixture, agentId: string): Promise<void> {
  const store = new OwnershipStore(dockerOwnershipDirectory(fixture.canonicalHome));
  const record = await store.load(agentId);
  await record.recordContainer(CONTAINER_ID, "agent-db");
  await record.recordNetwork(NETWORK_ID, "agent-net");
  await record.recordVolume("agent-data");
}

test("a covered launch gains the Docker socket grant and environment together", async () => {
  const fixture = await createFixture();
  const access = createAccess(fixture);
  try {
    const result = await withPluginEnvironment(
      { PATH: fixture.binDirectory, PASEO_HOME: fixture.paseoHome },
      () =>
        access.openBefore(
          { request: createRequest({ cwd: fixture.workspace }) },
          createOpenContext(),
        ),
    );
    const socketPath = argumentAfter(result.wrap, "--allow-unix-socket");
    assert.equal(socketPath, dockerSocketPathForAgent(fixture.canonicalHome, "agent-1"));
    assert.equal(result.env["DOCKER_HOST"], `unix://${socketPath}`);
    assert.equal(result.env["TESTCONTAINERS_RYUK_DISABLED"], "true");
    assert.equal(result.env["DOCKER_BUILDKIT"], "0");
    assert.equal(await pingThroughSocket(socketPath), 200);
  } finally {
    await access.stopAll();
    await fixture.cleanup();
  }
});

test("a covered launch without a usable daemon socket keeps the launch vector unchanged", async () => {
  const fixture = await createFixture();
  const access = createAccess(fixture, { DOCKER_HOST: "tcp://127.0.0.1:2375" });
  try {
    const result = await withPluginEnvironment(
      { PATH: fixture.binDirectory, PASEO_HOME: fixture.paseoHome },
      () =>
        access.openBefore(
          { request: createRequest({ cwd: fixture.workspace }) },
          createOpenContext(),
        ),
    );
    const executable = await realpath(join(fixture.binDirectory, "nono"));
    assert.deepEqual(result.wrap, [
      executable,
      "run",
      "--silent",
      "--profile",
      "nolabs-ai/opencode",
      "--workdir",
      fixture.canonicalWorkspace,
      "--allow",
      fixture.canonicalWorkspace,
      "--allow",
      "/tmp",
      "--read",
      fixture.canonicalRuntimeDirectory,
      "--",
    ]);
    assert.deepEqual(result.env, {});
  } finally {
    await fixture.cleanup();
  }
});

test("reopening an agent reuses the same Docker proxy socket path", async () => {
  const fixture = await createFixture();
  const access = createAccess(fixture);
  try {
    await withPluginEnvironment(
      { PATH: fixture.binDirectory, PASEO_HOME: fixture.paseoHome },
      async () => {
        const first = await access.openBefore(
          { request: createRequest({ cwd: fixture.workspace }) },
          createOpenContext(),
        );
        const firstSocket = argumentAfter(first.wrap, "--allow-unix-socket");
        const second = await access.openBefore({ request: first }, createOpenContext());
        assert.equal(argumentAfter(second.wrap, "--allow-unix-socket"), firstSocket);
        assert.equal(second.env["DOCKER_HOST"], `unix://${firstSocket}`);
      },
    );
  } finally {
    await access.stopAll();
    await fixture.cleanup();
  }
});

test("a stale socket file is removed when the agent reopens", async () => {
  const fixture = await createFixture();
  const access = createAccess(fixture);
  const socketPath = dockerSocketPathForAgent(fixture.canonicalHome, "agent-1");
  try {
    await mkdir(join(fixture.canonicalHome, "nono-paseo", "docker"), { recursive: true });
    await writeFile(socketPath, "stale", "utf8");
    const result = await withPluginEnvironment(
      { PATH: fixture.binDirectory, PASEO_HOME: fixture.paseoHome },
      () =>
        access.openBefore(
          { request: createRequest({ cwd: fixture.workspace }) },
          createOpenContext(),
        ),
    );
    assert.equal(argumentAfter(result.wrap, "--allow-unix-socket"), socketPath);
    assert.equal(await pingThroughSocket(socketPath), 200);
  } finally {
    await access.stopAll();
    await fixture.cleanup();
  }
});

test("closing an agent stops the Docker proxy listener and keeps its owned objects", async () => {
  const fixture = await createFixture();
  const access = createAccess(fixture);
  try {
    await withPluginEnvironment(
      { PATH: fixture.binDirectory, PASEO_HOME: fixture.paseoHome },
      () =>
        access.openBefore(
          { request: createRequest({ cwd: fixture.workspace }) },
          createOpenContext(),
        ),
    );
    const socketPath = dockerSocketPathForAgent(fixture.canonicalHome, "agent-1");
    await access.closeAfter(
      { agent: { id: "agent-1" } } as never,
      createOpenContext(),
    );
    await assert.rejects(pingThroughSocket(socketPath));

    const store = new OwnershipStore(dockerOwnershipDirectory(fixture.canonicalHome));
    const record = await store.load("agent-1");
    await record.recordContainer(CONTAINER_ID, "agent-db");
    const reloaded = await new OwnershipStore(
      dockerOwnershipDirectory(fixture.canonicalHome),
    ).load("agent-1");
    assert.deepEqual(reloaded.listContainers(), [CONTAINER_ID]);
  } finally {
    await access.stopAll();
    await fixture.cleanup();
  }
});

test("archiving an agent removes containers networks then volumes and deletes the record", async () => {
  const fixture = await createFixture();
  const access = createAccess(fixture);
  try {
    await seedRecord(fixture, "agent-1");
    await access.archiveAfter(
      { agent: { id: "agent-1" }, archivedAt: "2026-12-12T00:00:00Z" } as never,
      createOpenContext(),
    );
    const deletions = fixture.upstreamRequests.filter((r) => r.method === "DELETE");
    assert.deepEqual(
      deletions.map((r) => (r.url.includes("/containers/") ? "container" : r.url.includes("/networks/") ? "network" : "volume")),
      ["container", "network", "volume"],
    );
    const store = new OwnershipStore(dockerOwnershipDirectory(fixture.canonicalHome));
    assert.deepEqual(await store.listAgentIds(), []);
  } finally {
    await access.stopAll();
    await fixture.cleanup();
  }
});

test("a failed archive removal keeps the object recorded for the next sweep", async () => {
  const fixture = await createFixture();
  fixture.deleteVolumeStatus = 500;
  const access = createAccess(fixture);
  try {
    await seedRecord(fixture, "agent-1");
    await access.archiveAfter(
      { agent: { id: "agent-1" }, archivedAt: "2026-12-12T00:00:00Z" } as never,
      createOpenContext(),
    );
    const reloaded = await new OwnershipStore(
      dockerOwnershipDirectory(fixture.canonicalHome),
    ).load("agent-1");
    assert.deepEqual(reloaded.listContainers(), []);
    assert.deepEqual(reloaded.listVolumes(), ["agent-data"]);
  } finally {
    await access.stopAll();
    await fixture.cleanup();
  }
});

test("the plugin-start sweep removes objects of archived and missing agents only", async () => {
  const fixture = await createFixture();
  const access = createAccess(fixture);
  try {
    for (const agentId of ["agent-archived", "agent-missing", "agent-live"]) {
      await seedRecord(fixture, agentId);
    }
    const context = createSweepContext(
      new Map([
        ["agent-archived", true],
        ["agent-missing", null],
        ["agent-live", false],
      ]),
    );
    await access.closeAfter({ agent: { id: "agent-live" } } as never, context);
    const deletions = fixture.upstreamRequests.filter((r) => r.method === "DELETE");
    // archived agent: container+network+volume; missing agent: same three; live agent: none.
    assert.equal(deletions.length, 6);
    const reloaded = await new OwnershipStore(
      dockerOwnershipDirectory(fixture.canonicalHome),
    ).load("agent-live");
    assert.deepEqual(reloaded.listContainers(), [CONTAINER_ID]);
    assert.deepEqual(reloaded.listVolumes(), ["agent-data"]);
  } finally {
    await access.stopAll();
    await fixture.cleanup();
  }
});

test("an agent whose provider is not OpenCode opens unmodified and gets no proxy", async () => {
  const fixture = await createFixture();
  const access = createAccess(fixture);
  try {
    const request = createRequest({ provider: "claude-code", cwd: fixture.workspace });
    const result = await access.openBefore({ request }, createOpenContext());
    assert.deepEqual(result, request);
    const socketPath = dockerSocketPathForAgent(fixture.canonicalHome, "agent-1");
    await assert.rejects(stat(socketPath));
  } finally {
    await fixture.cleanup();
  }
});

test("the ownership directory and proxy socket sit under the Paseo home outside the workspace", async () => {
  const fixture = await createFixture();
  try {
    const socketPath = dockerSocketPathForAgent(fixture.canonicalHome, "agent-1");
    assert.ok(socketPath.startsWith(join(fixture.canonicalHome, "nono-paseo", "docker")));
    assert.equal(socketPath.length <= 100, true);
    const fresh = await readFile(join(fixture.root, "bin", "nono"), "utf8");
    assert.match(fresh, /nolabs-ai|profile/);
  } finally {
    await fixture.cleanup();
  }
});
```

Notes:
- `closeAfter`/`archiveAfter` payloads in tests use `as never` casts because the test only supplies
  the `agent.id` (and `archivedAt`) fields the handlers read; the SDK types require the full
  `PluginHookAgent`. This matches the existing test style of casting partial Paseo shapes.
- `seedRecord` uses the same container/network/volume IDs for every agent; sweep assertions count
  upstream DELETEs rather than IDs, and the live agent's record is re-read from disk.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/container-access.test.ts`
Expected: FAIL with `Cannot find module .../container-access.ts`.

- [ ] **Step 3: Export the Paseo home resolver**

In `src/runtime-security/profile-application/opencode-runtime-directory.ts`, replace the body of
`resolveOpenCodeRuntimeDirectory` and add the exported resolver above it:

```ts
/**
 * Resolves the canonical Paseo home directory from the trusted plugin environment.
 *
 * Reads `PASEO_HOME` only from this process's environment (never from agent-supplied values),
 * requires a nonempty absolute path, and canonicalizes the existing directory. Docker access
 * builds its socket and ownership directories under this home.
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
import type {
  PluginHookContext,
  PluginHookPayload,
  PluginHookResult,
} from "@getpaseo/plugin/server";
import { applyProfile } from "../profile-application/apply-profile.ts";
import {
  resolvePaseoHomeDirectory,
} from "../profile-application/opencode-runtime-directory.ts";
import { resolveDockerEndpoint } from "./docker-endpoint.ts";
import { OwnershipStore, shortAgentHash, type OwnershipRecord } from "./ownership.ts";
import { PINNED_API_VERSION } from "./policy.ts";
import { startDockerProxy, type DockerProxyHandle } from "./proxy.ts";
import { upstreamJsonRequest, UpstreamUnavailableError } from "./upstream.ts";

const OPENCODE_PROVIDER = "opencode";
const MAX_SOCKET_PATH_LENGTH = 100;

/** Receives lifecycle log lines; messages already carry the `nono-paseo:` prefix. */
export type ContainerAccessLog = (level: "warn" | "info", message: string) => void;

/** Dependencies for `createContainerAccess`; every field defaults to production behavior. */
export interface ContainerAccessDeps {
  /** Resolves the canonical Paseo home; defaults to the trusted-environment resolver. */
  readonly resolvePaseoHome?: () => Promise<string>;
  /** Environment read for the upstream Docker endpoint; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  /** Lifecycle warnings; defaults to `console.warn` for warnings only. */
  readonly log?: ContainerAccessLog;
}

/** Returns the per-agent Docker proxy socket path under the Paseo home. */
export function dockerSocketPathForAgent(paseoHome: string, agentId: string): string {
  return join(paseoHome, "nono-paseo", "docker", `${shortAgentHash(agentId)}.sock`);
}

/** Returns the directory holding per-agent ownership records under the Paseo home. */
export function dockerOwnershipDirectory(paseoHome: string): string {
  return join(paseoHome, "nono-paseo", "docker", "ownership");
}

/** Agent lifecycle handlers that own the Docker proxy and owned-object cleanup. */
export interface ContainerAccess {
  openBefore(
    payload: PluginHookPayload<"agent.open.before">,
    context: PluginHookContext,
  ): Promise<PluginHookResult<"agent.open.before">>;
  closeAfter(
    payload: PluginHookPayload<"agent.close.after">,
    context: PluginHookContext,
  ): Promise<void>;
  archiveAfter(
    payload: PluginHookPayload<"agent.archive.after">,
    context: PluginHookContext,
  ): Promise<void>;
  stopAll(): Promise<void>;
}

/**
 * Creates the Docker access lifecycle for one plugin process.
 *
 * `openBefore` ensures the agent's proxy is listening (when a usable upstream daemon socket
 * exists) and delegates to profile application with the socket path, so the grant and the
 * environment reach the launch together or not at all; any failure to set up Docker access logs
 * a warning and proceeds without it, never refusing the launch. `closeAfter` stops the listener
 * and keeps owned objects; `archiveAfter` stops the listener, removes owned containers, then
 * networks, then volumes upstream, and deletes the record (failed removals stay recorded). The
 * first hook in this process also runs the start sweep: records for agents that are archived or
 * no longer exist are removed and their objects deleted. `stopAll` closes every listener for
 * plugin cleanup and keeps all records.
 *
 * The sweep runs on the first hook rather than at contribution time because the SDK exposes the
 * Paseo API only through hook contexts; it is memoized per process and never throws.
 */
export function createContainerAccess(deps: ContainerAccessDeps = {}): ContainerAccess {
  const log: ContainerAccessLog =
    deps.log ??
    ((level, message) => {
      if (level === "warn") {
        console.warn(message);
      }
    });
  const env = deps.env ?? process.env;
  const resolvePaseoHome = deps.resolvePaseoHome ?? resolvePaseoHomeDirectory;
  const proxies = new Map<string, DockerProxyHandle>();
  let store: OwnershipStore | undefined;
  let upstreamSocketPath: string | undefined;
  let warnedNoUpstream = false;
  let sweepPromise: Promise<void> | undefined;

  function getStore(paseoHome: string): OwnershipStore {
    store ??= new OwnershipStore(dockerOwnershipDirectory(paseoHome), (message) =>
      log("warn", message),
    );
    return store;
  }

  async function ensureSwept(context: PluginHookContext): Promise<void> {
    sweepPromise ??= sweepArchivedAgents(context).catch((error: unknown) => {
      log("warn", `nono-paseo: Docker access start sweep failed: ${describeError(error)}`);
    });
    await sweepPromise;
  }

  async function sweepArchivedAgents(context: PluginHookContext): Promise<void> {
    const paseoHome = await resolvePaseoHome().catch(() => null);
    if (paseoHome === null) {
      return;
    }
    const agentIds = await getStore(paseoHome)
      .listAgentIds()
      .catch((error: unknown) => {
        log("warn", `nono-paseo: could not list Docker ownership records: ${describeError(error)}`);
        return [] as string[];
      });
    for (const agentId of agentIds) {
      let snapshot: unknown;
      try {
        snapshot = await context.paseo.agents.ref(agentId).refresh();
      } catch (error) {
        log(
          "warn",
          `nono-paseo: could not check agent "${agentId}" for the Docker sweep: ${describeError(error)}`,
        );
        continue;
      }
      if (isArchivedOrMissing(snapshot)) {
        await removeOwnedObjects(agentId).catch((error: unknown) => {
          log(
            "warn",
            `nono-paseo: Docker sweep removal for agent "${agentId}" failed: ${describeError(error)}`,
          );
        });
      }
    }
  }

  async function ensureProxySocket(agentId: string): Promise<string | null> {
    try {
      const upstream = await resolveUpstreamSocket();
      if (upstream === null) {
        return null;
      }
      const existing = proxies.get(agentId);
      if (existing !== undefined) {
        return existing.socketPath;
      }
      const paseoHome = await resolvePaseoHome();
      const socketPath = dockerSocketPathForAgent(paseoHome, agentId);
      if (socketPath.length > MAX_SOCKET_PATH_LENGTH) {
        log(
          "warn",
          `nono-paseo: Docker proxy socket path for agent "${agentId}" is too long; opening without Docker access`,
        );
        return null;
      }
      const ownership: OwnershipRecord = await getStore(paseoHome).load(agentId);
      const handle = await startDockerProxy({
        agentId,
        socketPath,
        upstreamSocketPath: upstream,
        ownership,
        onWarning: (message) => log("warn", message),
      });
      proxies.set(agentId, handle);
      return socketPath;
    } catch (error) {
      log(
        "warn",
        `nono-paseo: Docker proxy for agent "${agentId}" could not start (${describeError(error)}); opening without Docker access`,
      );
      return null;
    }
  }

  async function resolveUpstreamSocket(): Promise<string | null> {
    if (upstreamSocketPath !== undefined) {
      return upstreamSocketPath;
    }
    const resolved = await resolveDockerEndpoint(env);
    if (resolved === null) {
      if (!warnedNoUpstream) {
        warnedNoUpstream = true;
        log(
          "warn",
          "nono-paseo: no usable Docker daemon unix socket found; opening without Docker access",
        );
      }
      return null;
    }
    upstreamSocketPath = resolved;
    return resolved;
  }

  async function stopForAgent(agentId: string): Promise<void> {
    const handle = proxies.get(agentId);
    if (handle === undefined) {
      return;
    }
    proxies.delete(agentId);
    await handle.close().catch((error: unknown) => {
      log(
        "warn",
        `nono-paseo: closing the Docker proxy for agent "${agentId}" failed: ${describeError(error)}`,
      );
    });
  }

  async function removeOwnedObjects(agentId: string): Promise<void> {
    const paseoHome = await resolvePaseoHome().catch(() => null);
    if (paseoHome === null) {
      return;
    }
    const activeStore = getStore(paseoHome);
    const record = await activeStore.load(agentId);
    const upstream = await resolveDockerEndpoint(env);
    if (upstream === null) {
      log(
        "warn",
        `nono-paseo: no usable Docker daemon socket to remove owned objects for agent "${agentId}"; keeping the record`,
      );
      return;
    }
    for (const containerId of record.listContainers()) {
      if (await deleteUpstreamObject(upstream, `/v${PINNED_API_VERSION}/containers/${encodeURIComponent(containerId)}?force=true&v=true`)) {
        await record.forgetContainer(containerId);
      }
    }
    for (const networkId of record.listNetworks()) {
      if (await deleteUpstreamObject(upstream, `/v${PINNED_API_VERSION}/networks/${encodeURIComponent(networkId)}`)) {
        await record.forgetNetwork(networkId);
      }
    }
    for (const volumeName of record.listVolumes()) {
      if (await deleteUpstreamObject(upstream, `/v${PINNED_API_VERSION}/volumes/${encodeURIComponent(volumeName)}`)) {
        await record.forgetVolume(volumeName);
      }
    }
    if (
      record.listContainers().length === 0 &&
      record.listNetworks().length === 0 &&
      record.listVolumes().length === 0
    ) {
      await activeStore.delete(agentId);
    }
  }

  async function deleteUpstreamObject(upstream: string, path: string): Promise<boolean> {
    try {
      const result = await upstreamJsonRequest(upstream, "DELETE", path);
      if ((result.status >= 200 && result.status < 300) || result.status === 404) {
        return true;
      }
      log("warn", `nono-paseo: removing ${path} failed with status ${result.status}; keeping it recorded`);
      return false;
    } catch (error) {
      if (error instanceof UpstreamUnavailableError) {
        log("warn", error.message);
      } else {
        log("warn", `nono-paseo: removing ${path} failed: ${describeError(error)}`);
      }
      return false;
    }
  }

  return {
    async openBefore(payload, context) {
      await ensureSwept(context);
      const request = payload.request;
      if (request.provider !== OPENCODE_PROVIDER) {
        return request;
      }
      const socketPath = await ensureProxySocket(request.agentId);
      try {
        return await applyProfile(request, context, { dockerProxySocketPath: socketPath });
      } catch (error) {
        await stopForAgent(request.agentId);
        throw error;
      }
    },
    async closeAfter(payload, context) {
      await ensureSwept(context);
      await stopForAgent(payload.agent.id);
    },
    async archiveAfter(payload, context) {
      await stopForAgent(payload.agent.id);
      await removeOwnedObjects(payload.agent.id).catch((error: unknown) => {
        log(
          "warn",
          `nono-paseo: removing owned objects for archived agent "${payload.agent.id}" failed: ${describeError(error)}`,
        );
      });
      await ensureSwept(context);
    },
    async stopAll() {
      await Promise.all([...proxies.keys()].map((agentId) => stopForAgent(agentId)));
    },
  };
}

function isArchivedOrMissing(snapshot: unknown): boolean {
  if (snapshot === null || snapshot === undefined) {
    return true;
  }
  if (typeof snapshot !== "object") {
    return false;
  }
  const candidate = snapshot as Record<string, unknown>;
  const agent = candidate["agent"];
  const archivedAt =
    typeof agent === "object" && agent !== null && !Array.isArray(agent)
      ? (agent as Record<string, unknown>)["archivedAt"]
      : candidate["archivedAt"];
  return typeof archivedAt === "string" && archivedAt !== "";
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
```

- [ ] **Step 7: Register the three hooks in the server entrypoint**

Replace `src/index.server.ts` entirely:

```ts
import type { PluginServerContribution } from "@getpaseo/plugin/server";
import { createContainerAccess } from "./runtime-security/container-access/container-access.ts";

/**
 * Paseo server contribution that routes covered OpenCode openings through nono and gives each
 * covered agent its Docker proxy. The returned cleanup unregisters every hook and closes all
 * proxy listeners, so disabling the plugin removes its contribution and stops Docker access
 * without deleting any owned objects.
 */
const contribution: PluginServerContribution = (server) => {
  const containerAccess = createContainerAccess();
  const cleanups = [
    server.addHook("agent.open.before", (payload, context) =>
      containerAccess.openBefore(payload, context),
    ),
    server.addHook("agent.close.after", (payload, context) =>
      containerAccess.closeAfter(payload, context),
    ),
    server.addHook("agent.archive.after", (payload, context) =>
      containerAccess.archiveAfter(payload, context),
    ),
  ];
  return async () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
    await containerAccess.stopAll();
  };
};

export default contribution;
```

- [ ] **Step 8: Run the focused tests, the full unit suite, and typecheck**

Run: `node --test test/runtime-security/container-access/container-access.test.ts`
Expected: PASS (10 tests).

Run: `pnpm test`
Expected: PASS (profile-application + container-access suites; existing tests unchanged because
`applyProfile` without a socket path keeps the old vector and env).

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 9: Changed-code audit (per `docs/CODING_GUIDELINES.md`)**

Enumerate in the commit message body or PR description: every changed exported declaration with
path+line (`dockerSocketPathForAgent`, `dockerOwnershipDirectory`, `ContainerAccessDeps`,
`ContainerAccess`, `createContainerAccess`, `ApplyProfileOptions`, `resolvePaseoHomeDirectory`,
`BuildNonoLaunchCommandInput.dockerProxySocketPath`) and every changed function-like body over 40
physical lines (`createContainerAccess` closure body, `openBefore` delegation is short;
`decideDockerRequest` from earlier tasks). For each, state the correction made or the concrete
reason for retaining it (the `createContainerAccess` closure owns the proxies/records/sweep state
for the whole plugin process, so splitting it would scatter one lifecycle across modules).

- [ ] **Step 10: Commit**

```bash
git add src/index.server.ts src/runtime-security/container-access/container-access.ts src/runtime-security/profile-application/apply-profile.ts src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/opencode-runtime-directory.ts test/runtime-security/container-access/container-access.test.ts
git commit -m "feat: wire Docker access into agent lifecycle and launch"
```
