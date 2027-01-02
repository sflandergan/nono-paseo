import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { unixSocketPath } from "../../../src/runtime-security/docker-access/unix-socket-path.ts";
import {
  applyProfile,
  type ApplyProfileOptions,
} from "../../../src/runtime-security/profile-application/apply-profile.ts";
import { resolveDirectoryPath } from "../../../src/runtime-security/profile-application/directory-path.ts";
import { resolveFilePath } from "../../../src/runtime-security/profile-application/file-path.ts";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { noGitHubCliConfiguration, withPluginEnvironment } from "./plugin-environment.ts";

/** Applies the nono OpenCode profile to opening requests with scope, git, and Docker grants. */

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
  readonly paseoHome: string;
  readonly openCodeRuntimeDirectory: string;
  cleanup(): Promise<void>;
}

async function createLaunchFixture(): Promise<LaunchFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "apply-"));
  const binDirectory = join(root, "bin");
  await mkdir(binDirectory, { recursive: true });
  const executable = join(binDirectory, "nono");
  const paseoHome = join(root, "Paseo Home $draft; & cache");
  const runtimeDirectory = join(paseoHome, "runtime", "opencode");
  await mkdir(runtimeDirectory, { recursive: true });
  const openCodeRuntimeDirectory = await realpath(runtimeDirectory);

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

  return {
    root,
    binDirectory,
    executable,
    paseoHome,
    openCodeRuntimeDirectory,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

function withFixtureEnvironment<T>(
  fixture: LaunchFixture,
  operation: () => Promise<T>,
  environmentOverrides: Readonly<Record<string, string | undefined>> = {},
): Promise<T> {
  return withPluginEnvironment(
    {
      PATH: fixture.binDirectory,
      PASEO_HOME: fixture.paseoHome,
      // Tests that exercise the GitHub CLI configuration override GH_CONFIG_DIR.
      ...noGitHubCliConfiguration(join(fixture.root, "host-home")),
      ...environmentOverrides,
    },
    operation,
  );
}

type FixtureLaunchOptions = Partial<Pick<ApplyProfileOptions, "docker" | "profile">>;

/** Applies a profile with the fixture's nono executable and the official OpenCode profile by default. */
async function applyProfileWithFixture(
  fixture: LaunchFixture,
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
  options: FixtureLaunchOptions = {},
): Promise<PluginSessionOpenRequest> {
  return applyProfile(request, context, {
    docker: options.docker ?? null,
    nonoExecutable: await resolveFilePath(fixture.executable, "nono executable"),
    profile: options.profile ?? OPENCODE_PACK,
  });
}

function isMissingPathError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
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
    capabilities: {
      tools: true,
      disabledTools: [],
      appendSystemPrompt: true,
      mcpServers: true,
    },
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

function readFileArguments(wrap: readonly string[]): string[] {
  return directoriesAfterFlag(wrap, "--read-file");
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

async function createLinkedWorktreeScope(root: string): Promise<{
  readonly scopePath: string;
  readonly canonicalScope: string;
  readonly gitCommonDirectory: string;
}> {
  const mainRepository = join(root, "git-main");
  const gitCommonDirectory = join(mainRepository, ".git");
  const gitDirectory = join(gitCommonDirectory, "worktrees", "agent");
  const scopePath = join(root, "git-agent");
  await mkdir(join(gitCommonDirectory, "objects"), { recursive: true });
  await mkdir(join(gitCommonDirectory, "refs"), { recursive: true });
  await mkdir(gitDirectory, { recursive: true });
  await mkdir(scopePath, { recursive: true });
  await writeFile(join(scopePath, ".git"), `gitdir: ${gitDirectory}\n`, "utf8");
  await writeFile(join(gitDirectory, "HEAD"), "ref: refs/heads/agent\n", "utf8");
  await writeFile(join(gitDirectory, "gitdir"), `${join(scopePath, ".git")}\n`, "utf8");
  await writeFile(join(gitDirectory, "commondir"), "../..\n", "utf8");
  return {
    scopePath,
    canonicalScope: await realpath(scopePath),
    gitCommonDirectory: await realpath(gitCommonDirectory),
  };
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

test("an agent whose provider is not OpenCode opens unmodified", async () => {
  const fixture = await createLaunchFixture();
  try {
    const request = createRequest({ provider: "claude-code" });
    const result = await applyProfileWithFixture(
      fixture,
      request,
      createContext({ failOnWorkspaceAccess: true }),
    );

    assert.deepEqual(result, request);
  } finally {
    await fixture.cleanup();
  }
});

test("a provider id that only resembles opencode opens unmodified", async () => {
  const fixture = await createLaunchFixture();
  try {
    const request = createRequest({ provider: "opencode-custom" });
    const result = await applyProfileWithFixture(
      fixture,
      request,
      createContext({ failOnWorkspaceAccess: true }),
    );

    assert.deepEqual(result, request);
  } finally {
    await fixture.cleanup();
  }
});

test("a missing Paseo home prevents an OpenCode launch", async () => {
  const fixture = await createLaunchFixture();
  try {
    await withPluginEnvironment({ PATH: fixture.binDirectory, PASEO_HOME: undefined }, async () => {
      await assert.rejects(
        applyProfileWithFixture(
          fixture,
          createRequest(),
          createContext({ failOnWorkspaceAccess: true }),
        ),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /PASEO_HOME/);
          assert.match(error.message, /not set/i);
          assert.match(error.message, /standard launcher/i);
          return true;
        },
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an invalid Paseo home prevents an OpenCode launch", async () => {
  const fixture = await createLaunchFixture();
  const missingHome = join(fixture.root, "missing-paseo-home");
  try {
    await withPluginEnvironment(
      { PATH: fixture.binDirectory, PASEO_HOME: missingHome },
      async () => {
        await assert.rejects(
          applyProfileWithFixture(
            fixture,
            createRequest(),
            createContext({ failOnWorkspaceAccess: true }),
          ),
          (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.match(error.message, /Paseo home directory/i);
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

test("an agent-supplied Paseo home cannot change the read-only launch grant", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    const agentPaseoHome = join(fixture.root, "agent-chosen-home");
    await mkdir(requested, { recursive: true });

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(
        fixture,
        createRequest({
          cwd: requested,
          env: { PASEO_HOME: agentPaseoHome },
          metadata: { PASEO_HOME: agentPaseoHome },
        }),
        createContext({ failOnWorkspaceAccess: true }),
      ),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--read"), fixture.openCodeRuntimeDirectory);
  } finally {
    await fixture.cleanup();
  }
});

test("an OpenCode launch gets the profile for every opening reason and purpose", async () => {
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

          const result = await applyProfileWithFixture(
            fixture,
            request,
            createContext({ directory: workspace }),
          );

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

test("a launch uses the supplied OpenCode Playwright profile", async () => {
  const fixture = await createLaunchFixture();
  try {
    const profilePath = join(fixture.root, "opencode-playwright.json");
    await writeFile(profilePath, "{}\n", "utf8");
    const profile = await resolveFilePath(profilePath, "OpenCode Playwright profile");

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(fixture, createRequest({ cwd: fixture.root }), createContext(), {
        profile,
      }),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--profile"), profile);
  } finally {
    await fixture.cleanup();
  }
});

test("a launch uses the supplied official OpenCode profile", async () => {
  const fixture = await createLaunchFixture();
  try {
    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(fixture, createRequest({ cwd: fixture.root }), createContext()),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--profile"), "nolabs-ai/opencode");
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
      applyProfileWithFixture(
        fixture,
        createRequest({ workspaceId: "workspace-1", cwd: requested }),
        createContext({ directory: workspace }),
      ),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--workdir"), canonicalWorkspace);
    assert.deepEqual(allowedDirectories(result.wrap), [canonicalWorkspace, "/tmp"]);
    assert.deepEqual(readDirectories(result.wrap), [fixture.openCodeRuntimeDirectory]);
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
      applyProfileWithFixture(
        fixture,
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
      applyProfileWithFixture(
        fixture,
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
  const fixture = await createLaunchFixture();
  try {
    await withFixtureEnvironment(fixture, async () => {
      await assert.rejects(
        applyProfileWithFixture(
          fixture,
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
  const fixture = await createLaunchFixture();
  try {
    await withFixtureEnvironment(fixture, async () => {
      await assert.rejects(
        applyProfileWithFixture(
          fixture,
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
  const fixture = await createLaunchFixture();
  try {
    const workspace = join(fixture.root, "workspace");
    const outside = join(fixture.root, "workspace-other");
    await mkdir(workspace, { recursive: true });
    await mkdir(outside, { recursive: true });

    await withFixtureEnvironment(fixture, async () => {
      await assert.rejects(
        applyProfileWithFixture(
          fixture,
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

// The public Paseo SDK's launch-wrap contract (in `@getpaseo/plugin` `dist/server/lifecycle.d.ts`)
// lets an earlier `agent.open.before` hook set `wrap`; a later hook may omit it or return the same
// wrap, and a different wrap fails the opening.
test("a different wrap set by an earlier hook prevents an OpenCode launch", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const existingWrap = ["/usr/local/bin/other-launcher", "run"] as const;
    const request = createRequest({ cwd: requested, wrap: existingWrap });

    await withFixtureEnvironment(fixture, async () => {
      await assert.rejects(
        applyProfileWithFixture(fixture, request, createContext()),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /different launch arguments/i);
          assert.match(error.message, /wrap/i);
          return true;
        },
      );
    });
    assert.deepEqual(request.wrap, existingWrap);
  } finally {
    await fixture.cleanup();
  }
});

test("re-applying the profile to an already-wrapped OpenCode request keeps the same wrap", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });

    await withFixtureEnvironment(fixture, async () => {
      const first = await applyProfileWithFixture(
        fixture,
        createRequest({ cwd: requested }),
        createContext(),
      );
      assert.ok(first.wrap);

      const second = await applyProfileWithFixture(fixture, first, createContext());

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
      applyProfileWithFixture(fixture, request, createContext({ directory: workspace })),
    );

    assert.ok(result.wrap);
    assertUnrelatedFieldsPreserved(result, request);
    assert.equal(request.wrap, undefined);
  } finally {
    await fixture.cleanup();
  }
});

test("a supplied Docker daemon proxy socket adds its connect-only grant and environment", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const socketPath = unixSocketPath(
      join("/tmp", "nono-paseo", "agent.sock"),
      "Docker daemon proxy socket",
    );

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(
        fixture,
        createRequest({ cwd: requested }),
        createContext({ failOnWorkspaceAccess: true }),
        {
          docker: { socketPath, buildx: null, dockerClientConfigurationDirectory: null },
        },
      ),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--allow-unix-socket"), socketPath);
    assert.deepEqual(result.env, {
      DOCKER_HOST: `unix://${socketPath}`,
      TESTCONTAINERS_RYUK_DISABLED: "true",
      DOCKER_BUILDKIT: "0",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a Docker client configuration is granted read-write and its plugins read-only", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const buildxPath = join(fixture.root, "buildx");
    await mkdir(buildxPath);
    const buildxDirectory = await resolveDirectoryPath(buildxPath, "buildx directory");
    const configurationPath = join(fixture.root, "docker-config");
    await mkdir(configurationPath);
    const dockerClientConfigurationDirectory = await resolveDirectoryPath(
      configurationPath,
      "Docker client configuration directory",
    );
    const composePluginFile = join(fixture.root, "docker-compose");
    const buildxPluginFile = join(fixture.root, "docker-buildx");
    await writeFile(composePluginFile, "#!/bin/sh\n", { mode: 0o755 });
    await writeFile(buildxPluginFile, "#!/bin/sh\n", { mode: 0o755 });
    const composePluginPath = await resolveFilePath(composePluginFile, "Docker CLI plugin");
    const buildxPluginPath = await resolveFilePath(buildxPluginFile, "Docker CLI plugin");
    const socketPath = unixSocketPath(
      join("/tmp", "nono-paseo", "agent.sock"),
      "Docker daemon proxy socket",
    );

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(
        fixture,
        createRequest({ cwd: requested }),
        createContext({ failOnWorkspaceAccess: true }),
        {
          docker: {
            socketPath,
            buildx: { directory: buildxDirectory, builderName: "nono-paseo" },
            dockerClientConfigurationDirectory: {
              path: dockerClientConfigurationDirectory,
              dockerCliPluginFiles: [composePluginPath, buildxPluginPath],
            },
          },
        },
      ),
    );

    assert.ok(result.wrap);
    assert.ok(allowedDirectories(result.wrap).includes(buildxDirectory));
    assert.ok(allowedDirectories(result.wrap).includes(dockerClientConfigurationDirectory));
    assert.deepEqual(readFileArguments(result.wrap), [composePluginPath, buildxPluginPath]);
    assert.deepEqual(result.env, {
      DOCKER_HOST: `unix://${socketPath}`,
      TESTCONTAINERS_RYUK_DISABLED: "true",
      DOCKER_CONFIG: dockerClientConfigurationDirectory,
      BUILDX_CONFIG: buildxDirectory,
      BUILDX_BUILDER: "nono-paseo",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a Docker client configuration directory sets DOCKER_CONFIG", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const configurationPath = join(fixture.root, "docker-config");
    await mkdir(configurationPath);
    const dockerClientConfigurationDirectory = await resolveDirectoryPath(
      configurationPath,
      "Docker client configuration directory",
    );
    const socketPath = unixSocketPath(
      join("/tmp", "nono-paseo", "agent.sock"),
      "Docker daemon proxy socket",
    );

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(
        fixture,
        createRequest({ cwd: requested }),
        createContext({ failOnWorkspaceAccess: true }),
        {
          docker: {
            socketPath,
            buildx: null,
            dockerClientConfigurationDirectory: {
              path: dockerClientConfigurationDirectory,
              dockerCliPluginFiles: [],
            },
          },
        },
      ),
    );

    assert.ok(result.wrap);
    assert.ok(allowedDirectories(result.wrap).includes(dockerClientConfigurationDirectory));
    assert.deepEqual(readFileArguments(result.wrap), []);
    assert.deepEqual(result.env, {
      DOCKER_HOST: `unix://${socketPath}`,
      TESTCONTAINERS_RYUK_DISABLED: "true",
      DOCKER_CONFIG: dockerClientConfigurationDirectory,
      DOCKER_BUILDKIT: "0",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a launch whose Docker client configuration directory could not be created sets no DOCKER_CONFIG", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const buildxPath = join(fixture.root, "buildx");
    await mkdir(buildxPath);
    const buildxDirectory = await resolveDirectoryPath(buildxPath, "buildx directory");
    const socketPath = unixSocketPath(
      join("/tmp", "nono-paseo", "agent.sock"),
      "Docker daemon proxy socket",
    );

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(
        fixture,
        createRequest({ cwd: requested }),
        createContext({ failOnWorkspaceAccess: true }),
        {
          docker: {
            socketPath,
            buildx: { directory: buildxDirectory, builderName: "nono-paseo" },
            dockerClientConfigurationDirectory: null,
          },
        },
      ),
    );

    assert.ok(result.wrap);
    assert.ok(allowedDirectories(result.wrap).includes(buildxDirectory));
    assert.deepEqual(result.env, {
      DOCKER_HOST: `unix://${socketPath}`,
      TESTCONTAINERS_RYUK_DISABLED: "true",
      BUILDX_CONFIG: buildxDirectory,
      BUILDX_BUILDER: "nono-paseo",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a linked worktree workspace launches with write access to its git common directory", async () => {
  const fixture = await createLaunchFixture();
  try {
    const worktree = await createLinkedWorktreeScope(fixture.root);

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(
        fixture,
        createRequest({ workspaceId: "workspace-1", cwd: worktree.scopePath }),
        createContext({ directory: worktree.scopePath }),
      ),
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [fixture.openCodeRuntimeDirectory]);
    assert.deepEqual(allowedDirectories(result.wrap), [
      worktree.canonicalScope,
      "/tmp",
      worktree.gitCommonDirectory,
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a malformed git file launches without git grants", async () => {
  const fixture = await createLaunchFixture();
  try {
    const worktree = await createLinkedWorktreeScope(fixture.root);
    await writeFile(join(worktree.scopePath, ".git"), "broken pointer\n", "utf8");

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfileWithFixture(
        fixture,
        createRequest({ workspaceId: null, cwd: worktree.scopePath }),
        createContext({ failOnWorkspaceAccess: true }),
      ),
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [fixture.openCodeRuntimeDirectory]);
    assert.deepEqual(allowedDirectories(result.wrap), [worktree.canonicalScope, "/tmp"]);
  } finally {
    await fixture.cleanup();
  }
});

test("a host GitHub CLI configuration directory adds a read grant", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    const gitHubPath = join(fixture.root, "host-home", ".config", "gh");
    await mkdir(requested, { recursive: true });
    await mkdir(gitHubPath, { recursive: true });
    const gitHubCliConfigurationDirectory = await resolveDirectoryPath(
      gitHubPath,
      "GitHub CLI configuration directory",
    );

    const result = await withFixtureEnvironment(
      fixture,
      () =>
        applyProfileWithFixture(
          fixture,
          createRequest({ cwd: requested }),
          createContext({ failOnWorkspaceAccess: true }),
        ),
      { GH_CONFIG_DIR: gitHubPath },
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [
      fixture.openCodeRuntimeDirectory,
      gitHubCliConfigurationDirectory,
    ]);
    assert.deepEqual(result.env, {});
  } finally {
    await fixture.cleanup();
  }
});

test("a missing GitHub CLI configuration directory launches without a GitHub CLI read grant", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });

    const result = await withFixtureEnvironment(
      fixture,
      () =>
        applyProfileWithFixture(
          fixture,
          createRequest({ cwd: requested }),
          createContext({ failOnWorkspaceAccess: true }),
        ),
      { GH_CONFIG_DIR: join(fixture.root, "missing-gh") },
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [fixture.openCodeRuntimeDirectory]);
  } finally {
    await fixture.cleanup();
  }
});
