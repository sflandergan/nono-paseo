import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import type {
  PluginHookContext,
  PluginHookPayload,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import contribution from "../../src/index.server.ts";
import { agentIdFrom } from "../../src/runtime-security/agent-id.ts";
import { agentPathKeyFor } from "../../src/runtime-security/docker-access/agent-path-key.ts";
import { dockerDaemonProxySocketPath } from "../../src/runtime-security/docker-access/agent-proxy-registry.ts";
import { buildxDirectoryFor } from "../../src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../src/runtime-security/profile-application/directory-path.ts";
import { hookDeadlineFrom } from "../../src/runtime-security/hook-budget.ts";
import { resolvePaseoHomeDirectory } from "../../src/runtime-security/paseo-home.ts";
import { applyProfile } from "../../src/runtime-security/profile-application/apply-profile.ts";
import { findNonoExecutable } from "../../src/runtime-security/profile-application/nono-executable.ts";
import { prepareOpenCodeProfile } from "../../src/runtime-security/profile-application/prepare-opencode-profile.ts";
import {
  noGitHubCliConfiguration,
  withPluginEnvironment,
} from "./profile-application/plugin-environment.ts";
import {
  startFakeDockerDaemon,
  type FakeDockerDaemon,
} from "./docker-access/fake-docker-daemon.ts";

/** The plugin server entrypoint's opening and archiving hooks compose nono and Docker access. */

const PROFILE_DESCRIPTION = JSON.stringify({
  name: "opencode",
  filesystem: {},
  network: {},
  workdir: {},
});

const MISSING_PACK_MESSAGE =
  `The official OpenCode pack "nolabs-ai/opencode" is not installed. Run ` +
  `"nono pull nolabs-ai/opencode" on the Paseo daemon's host as the user that runs the daemon, ` +
  `then open the agent again. The pull can run pack hooks and change your OpenCode configuration.`;

const FAKE_NONO = `#!/bin/sh
PATH=/usr/bin:/bin
directory=$(dirname "$0")
printf '%s\\n' "$*" >> "$directory/calls"
if [ "$1" = "profile" ] && [ "$2" = "show" ] && [ "$3" = "nolabs-ai/opencode" ] && [ "$4" = "--json" ]; then
  if [ ! -f "$directory/pack-installed" ]; then
    echo 'nono: Profile not found: nolabs-ai/opencode' >&2
    exit 1
  fi
fi
case "$*" in
  why*) printf '{"status":"allowed","access":"read+write"}' ;;
  *"--format manifest"*) printf '{"filesystem":{"deny":[]}}' ;;
  *) printf '%s' '${PROFILE_DESCRIPTION}' ;;
esac
`;

const RECORDING_DOCKER = `#!/bin/sh
PATH=/usr/bin:/bin
if [ "$1" = "info" ]; then
  dir=$(dirname "$0")
  printf '[{"Name":"compose","Path":"%s/docker-compose"},{"Name":"buildx","Path":"%s/docker-buildx"}]' "$dir" "$dir"
  exit 0
fi
printf '%s\\n' "$@" > "$BUILDX_CONFIG/arguments"
printf '%s' "$DOCKER_HOST" > "$BUILDX_CONFIG/docker-host"
`;

async function installDocker(binDirectory: string, script: string): Promise<void> {
  await writeFile(join(binDirectory, "docker"), script, { mode: 0o755 });
}

interface Fixture {
  readonly binDirectory: string;
  readonly paseoHome: string;
  readonly canonicalHome: DirectoryPath;
  readonly workspace: string;
  readonly daemon: FakeDockerDaemon;
}

/**
 * Builds a Paseo home, a workspace, a fake nono, and a fake Docker daemon. The directory lives
 * under /tmp rather than the platform temporary directory because macOS temporary paths are long
 * enough to push the agent's socket path past the unix socket path limit.
 */
async function createFixture(
  t: TestContext,
  { packInstalled = true }: { readonly packInstalled?: boolean } = {},
): Promise<Fixture> {
  const parent = join("/tmp", "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "entry-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const binDirectory = join(root, "bin");
  await mkdir(binDirectory);
  await writeFile(join(binDirectory, "nono"), FAKE_NONO, { mode: 0o755 });
  if (packInstalled) await writeFile(join(binDirectory, "pack-installed"), "");
  await installDocker(binDirectory, RECORDING_DOCKER);
  await writeFile(join(binDirectory, "docker-compose"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(binDirectory, "docker-buildx"), "#!/bin/sh\n", { mode: 0o755 });
  const paseoHome = join(root, "home");
  await mkdir(join(paseoHome, "runtime", "opencode"), { recursive: true });
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const daemon = await startFakeDockerDaemon(root);
  t.after(() => daemon.close());
  return {
    binDirectory,
    paseoHome,
    canonicalHome: await resolveDirectoryPath(paseoHome, "Paseo home directory"),
    workspace,
    daemon,
  };
}

function dockerConfigDirectoryOf(fixture: Fixture): string {
  return join(
    dirname(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"))),
    "docker-config",
  );
}

type HookHandler = (payload: never, context: PluginHookContext) => unknown;

interface InstalledContribution {
  readonly hooks: readonly string[];
  open(
    payload: PluginHookPayload<"agent.open.before">,
    context: PluginHookContext,
  ): Promise<PluginSessionOpenRequest>;
  cleanup(): Promise<void>;
}

function installContribution(t: TestContext): InstalledContribution {
  const hooks: string[] = [];
  const handlers = new Map<string, HookHandler>();
  const server = {
    addHook(name: string, handler: HookHandler) {
      hooks.push(name);
      handlers.set(name, handler);
      return () => {
        handlers.delete(name);
      };
    },
  };
  const cleanup = contribution(server as never);
  let finished = false;
  const finish = async (): Promise<void> => {
    if (finished) return;
    finished = true;
    if (typeof cleanup === "function") await cleanup();
  };
  t.after(finish);
  return {
    hooks,
    async open(payload, context) {
      const handler = handlers.get("agent.open.before");
      assert.ok(handler, "the contribution registers an opening hook");
      const result = await handler(payload as never, context);
      assert.ok(result !== undefined);
      return result as PluginSessionOpenRequest;
    },
    cleanup: finish,
  };
}

function hookContext(): PluginHookContext {
  return {
    signal: new AbortController().signal,
    paseo: {
      agents: {
        ref: (agentId: string) => ({
          refresh: async () => ({ agent: { id: agentId, archivedAt: null } }),
        }),
      },
      workspaces: { ref: () => ({ refresh: async () => null }) },
    } as unknown as PluginHookContext["paseo"],
  };
}

function openRequest(
  fixture: Fixture,
  overrides: Partial<PluginSessionOpenRequest> = {},
): PluginSessionOpenRequest {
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
    capabilities: { tools: false, disabledTools: [], appendSystemPrompt: false, mcpServers: false },
    tools: [],
    env: {},
    mcpServers: {},
    ...overrides,
  };
}

function openThroughContribution(
  fixture: Fixture,
  installed: InstalledContribution,
  openRequestValue = openRequest(fixture),
  environment: Readonly<Record<string, string | undefined>> = {},
): Promise<PluginSessionOpenRequest> {
  return withPluginEnvironment(
    {
      PATH: fixture.binDirectory,
      PASEO_HOME: fixture.paseoHome,
      ...noGitHubCliConfiguration(fixture.paseoHome),
      ...environment,
    },
    () => installed.open({ request: openRequestValue }, hookContext()),
  );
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

async function captureWarnings<T>(
  operation: () => Promise<T>,
): Promise<{ readonly result: T; readonly warnings: string[] }> {
  const warnings: string[] = [];
  const previous = console.warn;
  console.warn = (message?: unknown) => {
    warnings.push(String(message));
  };
  try {
    return { result: await operation(), warnings };
  } finally {
    console.warn = previous;
  }
}

test("a launch of a supported provider gains the socket, Docker client configuration, and buildx grants and their environment together", async (t) => {
  const fixture = await createFixture(t);
  const installed = installContribution(t);
  const result = await openThroughContribution(fixture, installed, openRequest(fixture), {
    DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
  });
  const socketPath = socketArgument(result.wrap);
  const buildxDirectory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"));
  const dockerClientConfigurationDirectory = dockerConfigDirectoryOf(fixture);
  assert.equal(
    socketPath,
    dockerDaemonProxySocketPath(fixture.canonicalHome, agentIdFrom("agent-1")),
  );
  assert.ok(
    result.wrap?.some(
      (argument, index) => argument === buildxDirectory && result.wrap?.[index - 1] === "--allow",
    ),
  );
  assert.ok(
    result.wrap?.some(
      (argument, index) =>
        argument === dockerClientConfigurationDirectory && result.wrap?.[index - 1] === "--allow",
    ),
  );
  const wrap = result.wrap ?? [];
  const readFiles = wrap.flatMap((argument, index) =>
    argument === "--read-file" ? [wrap[index + 1]] : [],
  );
  assert.deepEqual(readFiles, [
    await realpath(join(fixture.binDirectory, "docker-compose")),
    await realpath(join(fixture.binDirectory, "docker-buildx")),
  ]);
  assert.deepEqual(result.env, {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    DOCKER_CONFIG: dockerClientConfigurationDirectory,
    BUILDX_CONFIG: buildxDirectory,
    BUILDX_BUILDER: "nono-paseo",
  });
  assert.equal(await pingStatus(socketPath ?? ""), 200);
  assert.match(await readFile(join(buildxDirectory, "arguments"), "utf8"), /^buildx\ncreate\n/);
  await installed.cleanup();
});

test("a launch whose buildx builder definition cannot be written sets the legacy builder flag", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture.binDirectory, "#!/bin/sh\necho 'no buildx' >&2\nexit 1\n");
  const installed = installContribution(t);
  const { result, warnings } = await captureWarnings(() =>
    openThroughContribution(fixture, installed, openRequest(fixture), {
      DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
    }),
  );
  const socketPath = socketArgument(result.wrap);
  assert.deepEqual(result.env, {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    DOCKER_CONFIG: dockerConfigDirectoryOf(fixture),
    DOCKER_BUILDKIT: "0",
  });
  assert.ok(result.wrap?.includes(dockerConfigDirectoryOf(fixture)));
  assert.equal(result.wrap?.includes("--read-file"), false);
  assert.equal(
    result.wrap?.includes(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"))),
    false,
  );
  assert.ok(warnings.some((message) => message.includes("no buildx")));
  await installed.cleanup();
});

test("a launch of a supported provider without a usable Docker daemon is unchanged and the reason is reported once", async (t) => {
  const fixture = await createFixture(t);
  const installed = installContribution(t);
  const { result, warnings } = await captureWarnings(() =>
    withPluginEnvironment(
      {
        PATH: fixture.binDirectory,
        PASEO_HOME: fixture.paseoHome,
        ...noGitHubCliConfiguration(fixture.paseoHome),
        DOCKER_HOST: "tcp://127.0.0.1:2375",
      },
      async () => {
        const request = openRequest(fixture);
        const context = hookContext();
        const nonoExecutable = await findNonoExecutable();
        const profile = await prepareOpenCodeProfile({
          nonoExecutable,
          paseoHome: await resolvePaseoHomeDirectory(),
          logger: { warn: () => {} },
          signal: context.signal,
          deadline: hookDeadlineFrom(),
        });
        const withoutDocker = await applyProfile(request, context, {
          docker: null,
          nonoExecutable,
          profile,
        });
        const first = await installed.open({ request }, hookContext());
        const second = await installed.open(
          { request: openRequest(fixture, { agentId: "agent-2" }) },
          hookContext(),
        );
        return { withoutDocker, first, second };
      },
    ),
  );
  assert.deepEqual(result.first, result.withoutDocker);
  assert.deepEqual(result.second.wrap, result.withoutDocker.wrap);
  assert.deepEqual(result.second.env, result.withoutDocker.env);
  assert.equal(warnings.filter((message) => message.includes("DOCKER_HOST uses tcp://")).length, 1);
  await installed.cleanup();
});

test("an opening with a missing official OpenCode pack is refused before any Docker access is set up", async (t) => {
  const fixture = await createFixture(t, { packInstalled: false });
  const installed = installContribution(t);
  await assert.rejects(
    openThroughContribution(fixture, installed, openRequest(fixture), {
      DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, MISSING_PACK_MESSAGE);
      return true;
    },
  );
  await assert.rejects(stat(join(fixture.paseoHome, "nono-paseo")), { code: "ENOENT" });
  await installed.cleanup();
});

test("an opening of a supported provider checks the official OpenCode pack once", async (t) => {
  const fixture = await createFixture(t);
  const installed = installContribution(t);
  await openThroughContribution(fixture, installed, openRequest(fixture), {
    DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
  });
  const calls = (await readFile(join(fixture.binDirectory, "calls"), "utf8"))
    .split("\n")
    .filter((call) => call !== "");
  assert.equal(calls.filter((call) => call === "profile show nolabs-ai/opencode --json").length, 1);
  await installed.cleanup();
});

test("an agent of another provider opens unchanged and gets no Docker daemon proxy", async (t) => {
  const fixture = await createFixture(t);
  const installed = installContribution(t);
  const request = openRequest(fixture, { provider: "claude-code" });
  assert.deepEqual(await openThroughContribution(fixture, installed, request), request);
  await assert.rejects(
    pingStatus(dockerDaemonProxySocketPath(fixture.canonicalHome, agentIdFrom("agent-1"))),
  );
  await installed.cleanup();
});

test("only opening and archiving are hooked, so closing an agent keeps its proxy and Docker objects", (t) => {
  const installed = installContribution(t);
  assert.deepEqual(installed.hooks, ["agent.open.before", "agent.archive.after"]);
});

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
