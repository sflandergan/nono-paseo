import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { applyProfile } from "../../../src/runtime-security/profile-application/apply-profile.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");
const usableProfileDescription = JSON.stringify({
  name: "opencode",
  description: "OpenCode from an installed pack release",
  extends: null,
  filesystem: {},
  network: {},
  workdir: {},
});

interface LaunchFixture {
  readonly root: string;
  readonly binDirectory: string;
  readonly executable: string;
  readonly daemonHome: string;
  readonly bridgeDirectory: string;
  cleanup(): Promise<void>;
}

async function createLaunchFixture(includeNono = true): Promise<LaunchFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "apply-"));
  const binDirectory = join(root, "bin");
  await mkdir(binDirectory, { recursive: true });
  const executable = join(binDirectory, "nono");
  const daemonHome = join(root, "Paseo Home $draft; & cache");
  const generatedBridge = join(daemonHome, "runtime", "opencode");
  await mkdir(generatedBridge, { recursive: true });
  const bridgeDirectory = await realpath(generatedBridge);

  if (includeNono) {
    const argumentLog = join(root, "arguments.log");
    const script = [
      "#!/bin/sh",
      "PATH=/usr/bin:/bin",
      `printf '%s\\n' "$@" > '${argumentLog}'`,
      `printf '%s' '${usableProfileDescription}'`,
      "exit 0",
    ].join("\n");
    await writeFile(executable, script, { mode: 0o755 });
    await chmod(executable, 0o755);
  }

  return {
    root,
    binDirectory,
    executable,
    daemonHome,
    bridgeDirectory,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

interface PluginEnvironment {
  readonly pathValue: string;
  readonly daemonHome: string | undefined;
}

// Tests that call this helper must stay sequential because it mutates the plugin process
// environment; node:test runs top-level tests in a file sequentially by default.
async function withPluginEnvironment<T>(
  environment: PluginEnvironment,
  operation: () => Promise<T>,
): Promise<T> {
  const previousPath = process.env.PATH;
  const previousHome = process.env.PASEO_HOME;
  process.env.PATH = environment.pathValue;
  setEnvironmentValue("PASEO_HOME", environment.daemonHome);
  try {
    return await operation();
  } finally {
    setEnvironmentValue("PATH", previousPath);
    setEnvironmentValue("PASEO_HOME", previousHome);
  }
}

function setEnvironmentValue(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function isMissingPathError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

function withFixtureEnvironment<T>(
  fixture: LaunchFixture,
  operation: () => Promise<T>,
): Promise<T> {
  return withPluginEnvironment(
    { pathValue: fixture.binDirectory, daemonHome: fixture.daemonHome },
    operation,
  );
}

function createRequest(overrides: Partial<PluginSessionOpenRequest> = {}): PluginSessionOpenRequest {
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

interface ContextOptions {
  readonly directory?: string | null;
  readonly refreshError?: Error;
  readonly signal?: AbortSignal;
  readonly failOnWorkspaceAccess?: boolean;
}

function createContext(options: ContextOptions = {}): PluginHookContext {
  const workspaces = {
    ref(workspaceId: string) {
      if (options.failOnWorkspaceAccess) {
        throw new Error(`workspace access was not expected for ${workspaceId}`);
      }
      return {
        async refresh() {
          if (options.refreshError) {
            throw options.refreshError;
          }
          return options.directory ? { workspaceDirectory: options.directory } : null;
        },
      };
    },
  };
  return {
    signal: options.signal ?? new AbortController().signal,
    paseo: { workspaces } as unknown as PluginHookContext["paseo"],
  };
}

function argumentAfter(wrap: readonly string[], flag: string): string {
  const index = wrap.indexOf(flag);
  assert.notEqual(index, -1, `expected ${flag} in the launch arguments`);
  return wrap[index + 1];
}

function allowedDirectories(wrap: readonly string[]): string[] {
  return directoriesAfterFlag(wrap, "--allow");
}

function readDirectories(wrap: readonly string[]): string[] {
  return directoriesAfterFlag(wrap, "--read");
}

function directoriesAfterFlag(wrap: readonly string[], flag: string): string[] {
  const directories: string[] = [];
  for (let index = 0; index < wrap.length - 1; index += 1) {
    if (wrap[index] === flag) {
      directories.push(wrap[index + 1]);
    }
  }
  return directories;
}

function assertUnrelatedFieldsPreserved(
  result: PluginSessionOpenRequest,
  request: PluginSessionOpenRequest,
): void {
  assert.equal(result.agentId, request.agentId);
  assert.equal(result.workspaceId, request.workspaceId);
  assert.equal(result.provider, request.provider);
  assert.equal(result.cwd, request.cwd);
  assert.equal(result.reason, request.reason);
  assert.equal(result.purpose, request.purpose);
  assert.equal(result.title, request.title);
  assert.equal(result.background, request.background);
  assert.deepEqual(result.labels, request.labels);
  assert.deepEqual(result.metadata, request.metadata);
  assert.deepEqual(result.appendSystemPrompt, request.appendSystemPrompt);
  assert.deepEqual(result.env, request.env);
  assert.deepEqual(result.mcpServers, request.mcpServers);
  assert.deepEqual(result.tools, request.tools);
}

test("a non-OpenCode opening passes through without a daemon home", async () => {
  const fixture = await createLaunchFixture(false);
  try {
    const request = createRequest({ provider: "claude-code" });
    const result = await withPluginEnvironment(
      { pathValue: fixture.binDirectory, daemonHome: undefined },
      () => applyProfile(request, createContext({ failOnWorkspaceAccess: true })),
    );

    assert.deepEqual(result, request);
    assert.equal(result.wrap, undefined);
  } finally {
    await fixture.cleanup();
  }
});

test("a custom provider passes through with an invalid daemon home", async () => {
  const fixture = await createLaunchFixture(false);
  try {
    const request = createRequest({ provider: "opencode-custom" });
    const result = await withPluginEnvironment(
      { pathValue: fixture.binDirectory, daemonHome: "relative/daemon-home" },
      () => applyProfile(request, createContext({ failOnWorkspaceAccess: true })),
    );

    assert.deepEqual(result, request);
    assert.equal(result.wrap, undefined);
  } finally {
    await fixture.cleanup();
  }
});

test("a missing daemon home prevents an OpenCode launch", async () => {
  const fixture = await createLaunchFixture();
  try {
    await withPluginEnvironment(
      { pathValue: fixture.binDirectory, daemonHome: undefined },
      async () => {
        await assert.rejects(
          applyProfile(createRequest(), createContext({ failOnWorkspaceAccess: true })),
          (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.match(error.message, /PASEO_HOME/);
            assert.match(error.message, /not set/i);
            assert.match(error.message, /standard launcher/i);
            return true;
          },
        );
      },
    );
  } finally {
    await fixture.cleanup();
  }
});

test("an invalid daemon home prevents an OpenCode launch without creating it", async () => {
  const fixture = await createLaunchFixture();
  const missingHome = join(fixture.root, "missing-daemon-home");
  try {
    await withPluginEnvironment(
      { pathValue: fixture.binDirectory, daemonHome: missingHome },
      async () => {
        await assert.rejects(
          applyProfile(createRequest(), createContext({ failOnWorkspaceAccess: true })),
          (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.match(error.message, /daemon home/i);
            assert.match(error.message, /does not exist/i);
            assert.match(error.message, /standard launcher/i);
            return true;
          },
        );
      },
    );
    await assert.rejects(stat(missingHome), (error: unknown) => isMissingPathError(error));
  } finally {
    await fixture.cleanup();
  }
});

test("an agent-supplied daemon home cannot choose the bridge read grant", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    const agentHome = join(fixture.root, "agent-chosen-home");
    const agentBridge = join(agentHome, "runtime", "opencode");
    await mkdir(requested, { recursive: true });
    await mkdir(agentBridge, { recursive: true });

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({
          cwd: requested,
          env: { PASEO_HOME: agentHome },
          metadata: { PASEO_HOME: agentHome },
        }),
        createContext({ failOnWorkspaceAccess: true }),
      ),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--read"), fixture.bridgeDirectory);
    assert.notEqual(argumentAfter(result.wrap, "--read"), await realpath(agentBridge));
  } finally {
    await fixture.cleanup();
  }
});

test("every OpenCode opening reason and purpose applies the profile", async () => {
  const fixture = await createLaunchFixture();
  const workspace = join(fixture.root, "workspace");
  const requested = join(workspace, "src");
  await mkdir(requested, { recursive: true });
  const reasons = ["create", "resume", "refresh", "import"] as const;
  const purposes = ["interactive", "history"] as const;
  try {
    await withFixtureEnvironment(fixture, async () => {
      for (const [reasonIndex, reason] of reasons.entries()) {
        for (const [purposeIndex, purpose] of purposes.entries()) {
          const request = createRequest({
            workspaceId: "workspace-1",
            cwd: requested,
            reason,
            purpose,
            background: (reasonIndex + purposeIndex) % 2 === 0,
          });

          const result = await applyProfile(request, createContext({ directory: workspace }));

          assert.ok(result.wrap, `${reason}/${purpose} should receive a launch wrap`);
          assert.equal(result.wrap[0], await realpath(fixture.executable));
          assert.equal(result.reason, reason);
          assert.equal(result.purpose, purpose);
        }
      }
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an agent attached to a local workspace scopes the profile to the workspace directory", async () => {
  const fixture = await createLaunchFixture();
  try {
    const workspace = join(fixture.root, "workspace");
    const requested = join(workspace, "packages", "app");
    await mkdir(requested, { recursive: true });
    const canonicalWorkspace = await realpath(workspace);

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({ workspaceId: "workspace-1", cwd: requested }),
        createContext({ directory: workspace }),
      ),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--workdir"), canonicalWorkspace);
    assert.deepEqual(allowedDirectories(result.wrap), [canonicalWorkspace, "/tmp"]);
    assert.deepEqual(readDirectories(result.wrap), [fixture.bridgeDirectory]);
    assert.ok(!allowedDirectories(result.wrap).includes(await realpath(requested)));
  } finally {
    await fixture.cleanup();
  }
});

test("an agent attached to a worktree workspace uses the worktree rather than the source checkout", async () => {
  const fixture = await createLaunchFixture();
  try {
    const sourceCheckout = join(fixture.root, "source");
    const worktree = join(fixture.root, "worktrees", "agent");
    await mkdir(sourceCheckout, { recursive: true });
    await mkdir(worktree, { recursive: true });
    const canonicalWorktree = await realpath(worktree);

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({ workspaceId: "workspace-1", cwd: worktree }),
        createContext({ directory: worktree }),
      ),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--workdir"), canonicalWorktree);
    assert.ok(allowedDirectories(result.wrap).includes(canonicalWorktree));
    assert.ok(!allowedDirectories(result.wrap).includes(await realpath(sourceCheckout)));
  } finally {
    await fixture.cleanup();
  }
});

test("an OpenCode agent without a workspace scopes the profile to its requested directory", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const canonicalRequested = await realpath(requested);

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({ workspaceId: null, cwd: requested }),
        createContext({ failOnWorkspaceAccess: true }),
      ),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--workdir"), canonicalRequested);
    assert.ok(allowedDirectories(result.wrap).includes(canonicalRequested));
  } finally {
    await fixture.cleanup();
  }
});

test("a missing requested directory prevents an OpenCode launch", async () => {
  const fixture = await createLaunchFixture(false);
  try {
    await withFixtureEnvironment(fixture, async () => {
      await assert.rejects(
        applyProfile(
          createRequest({ workspaceId: null, cwd: join(fixture.root, "missing") }),
          createContext(),
        ),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /agent working directory/i);
          assert.match(error.message, /does not exist/i);
          return true;
        },
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("unavailable workspace data prevents an OpenCode launch", async () => {
  const fixture = await createLaunchFixture(false);
  try {
    await withFixtureEnvironment(fixture, async () => {
      await assert.rejects(
        applyProfile(
          createRequest({ workspaceId: "workspace-1", cwd: fixture.root }),
          createContext({ directory: null }),
        ),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /workspace "workspace-1"/i);
          assert.match(error.message, /refresh the workspace/i);
          return true;
        },
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an agent directory outside its workspace prevents launch", async () => {
  const fixture = await createLaunchFixture(false);
  try {
    const workspace = join(fixture.root, "workspace");
    const outside = join(fixture.root, "workspace-other");
    await mkdir(workspace, { recursive: true });
    await mkdir(outside, { recursive: true });

    await withFixtureEnvironment(fixture, async () => {
      await assert.rejects(
        applyProfile(
          createRequest({ workspaceId: "workspace-1", cwd: outside }),
          createContext({ directory: workspace }),
        ),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /outside/i);
          return true;
        },
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an existing different launch wrap prevents the OpenCode launch", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const existingWrap = ["/usr/local/bin/other-launcher", "run"] as const;
    const request = createRequest({ cwd: requested, wrap: existingWrap });

    await withFixtureEnvironment(fixture, async () => {
      await assert.rejects(applyProfile(request, createContext()), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /different launch arguments/i);
        assert.match(error.message, /wrap/i);
        return true;
      });
    });
    assert.deepEqual(request.wrap, existingWrap);
  } finally {
    await fixture.cleanup();
  }
});

test("an existing identical launch wrap is retained", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });

    await withFixtureEnvironment(fixture, async () => {
      const first = await applyProfile(createRequest({ cwd: requested }), createContext());
      assert.ok(first.wrap);

      const second = await applyProfile(first, createContext());

      assert.deepEqual(second.wrap, first.wrap);
    });
  } finally {
    await fixture.cleanup();
  }
});

test("applying the profile preserves unrelated launch settings", async () => {
  const fixture = await createLaunchFixture();
  try {
    const workspace = join(fixture.root, "workspace");
    const requested = join(workspace, "app");
    await mkdir(requested, { recursive: true });
    const request = createRequest({
      workspaceId: "workspace-1",
      cwd: requested,
      reason: "import",
      purpose: "history",
      title: "Imported agent",
      background: true,
      labels: { source: "history" },
      metadata: { owner: "test" },
      appendSystemPrompt: ["keep this instruction"],
      env: { KEEP: "value" },
    });

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(request, createContext({ directory: workspace })),
    );

    assert.ok(result.wrap);
    assertUnrelatedFieldsPreserved(result, request);
    assert.equal(request.wrap, undefined);
  } finally {
    await fixture.cleanup();
  }
});
