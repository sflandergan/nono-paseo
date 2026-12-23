import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import { resolveFilePath } from "../../../src/runtime-security/profile-application/file-path.ts";
import type { GitDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";
import { buildNonoLaunchCommand } from "../../../src/runtime-security/profile-application/nono.ts";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { writeOpenCodePlaywrightProfile } from "../../../src/runtime-security/profile-application/opencode-playwright-profile-file.ts";
import { withPluginEnvironment } from "./plugin-environment.ts";

/** The nono executable lookup, profile check, and automatic official pack pull before a launch. */

const fixtureParent = join(tmpdir(), "nono-paseo");
const usableProfileDescription = JSON.stringify({
  name: "opencode",
  description: "OpenCode from an installed pack release",
  extends: null,
  filesystem: {},
  network: {},
  workdir: {},
});

interface NonoFixture {
  readonly root: string;
  readonly binDirectory: string;
  readonly executable: string;
  readonly argumentLog: string;
  readonly openCodeRuntimeDirectory: DirectoryPath;
  cleanup(): Promise<void>;
}

interface FakeNonoOptions {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number;
  readonly sleepMilliseconds?: number;
}

async function createFixture(options: FakeNonoOptions = {}): Promise<NonoFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "nono-"));
  const executableDirectory = join(root, "real");
  const binDirectory = join(root, "bin");
  await mkdir(executableDirectory, { recursive: true });
  await mkdir(binDirectory, { recursive: true });
  const executable = join(executableDirectory, "nono");
  const argumentLog = join(root, "arguments.log");
  const openCodeRuntimeDirectory = await createOpenCodeRuntimeDirectory(root);

  const lines = ["#!/bin/sh", "PATH=/usr/bin:/bin", `printf '%s\\n' "$@" > '${argumentLog}'`];
  if (options.sleepMilliseconds !== undefined) {
    lines.push(`sleep ${options.sleepMilliseconds / 1000}`);
  }
  if (options.stderr !== undefined) {
    lines.push(`printf '%s' '${options.stderr}' >&2`);
  }
  lines.push(`printf '%s' '${options.stdout ?? ""}'`);
  lines.push(`exit ${options.exitCode ?? 0}`);
  await writeFile(executable, lines.join("\n"), { mode: 0o755 });
  await chmod(executable, 0o755);
  await symlink(executable, join(binDirectory, "nono"));

  return {
    root,
    binDirectory,
    executable,
    argumentLog,
    openCodeRuntimeDirectory,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function createOpenCodeRuntimeDirectory(root: string): Promise<DirectoryPath> {
  const paseoHome = join(root, "Paseo Home $draft; & cache");
  const openCodeRuntimeDirectory = join(paseoHome, "runtime", "opencode");
  await mkdir(openCodeRuntimeDirectory, { recursive: true });
  return resolveDirectoryPath(openCodeRuntimeDirectory, "OpenCode runtime directory");
}

interface LinkedGitDirectoriesFixture {
  readonly gitDirectories: GitDirectories;
  readonly gitDirectory: DirectoryPath;
  readonly gitCommonDirectory: DirectoryPath;
}

async function createLinkedGitDirectories(root: string): Promise<LinkedGitDirectoriesFixture> {
  const gitCommonDirectoryPath = join(root, "main repo $draft; & cache", ".git");
  const gitDirectoryPath = join(gitCommonDirectoryPath, "worktrees", "agent");
  await mkdir(gitDirectoryPath, { recursive: true });
  await mkdir(join(gitCommonDirectoryPath, "objects"), { recursive: true });
  await mkdir(join(gitCommonDirectoryPath, "refs"), { recursive: true });
  const gitDirectory = await resolveDirectoryPath(gitDirectoryPath, "git directory");
  const gitCommonDirectory = await resolveDirectoryPath(
    gitCommonDirectoryPath,
    "git common directory",
  );
  return {
    gitDirectories: {
      worktree: "linked",
      gitDirectory,
      gitCommonDirectory,
    },
    gitDirectory,
    gitCommonDirectory,
  };
}

function launchWithGitDirectories(
  fixture: NonoFixture,
  scope: DirectoryPath,
  gitDirectories: GitDirectories,
) {
  return withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
    buildNonoLaunchCommand({
      scope,
      profile: OPENCODE_PACK,
      openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
      gitDirectories,
      gitHubCliConfigurationDirectory: null,
      dockerProxySocketPath: null,
      buildxDirectory: null,
      dockerClientConfigurationDirectory: null,
      dockerCliPluginFiles: [],
    }),
  );
}

async function readArgumentLog(path: string): Promise<string[]> {
  const contents = await readFile(path, "utf8");
  return contents.trimEnd().split("\n");
}

interface AutoPullFixture extends Omit<NonoFixture, "argumentLog"> {
  readonly invocationLog: string;
  readonly marker: string;
}

interface AutoPullFixtureOptions {
  readonly installedInitially?: boolean;
  readonly profileOutput?: string;
  readonly pullResult?: "install" | "fail";
  readonly pullError?: string;
  readonly pullSleepMilliseconds?: number;
}

/**
 * A fake nono whose profile appears only after `nono pull` succeeds. Every invocation is recorded
 * so tests can distinguish a missing pack, the automatic pull, and the recheck.
 */
async function createAutoPullFixture(
  options: AutoPullFixtureOptions = {},
): Promise<AutoPullFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "nono-autopull-"));
  const executableDirectory = join(root, "real");
  const binDirectory = join(root, "bin");
  await mkdir(executableDirectory, { recursive: true });
  await mkdir(binDirectory, { recursive: true });
  const executable = join(executableDirectory, "nono");
  const invocationLog = join(root, "invocations.log");
  const argumentLog = join(root, "arguments.log");
  const marker = join(root, "pack-installed");
  const openCodeRuntimeDirectory = await createOpenCodeRuntimeDirectory(root);
  if (options.installedInitially === true) {
    await writeFile(marker, "");
  }

  await writeFile(
    executable,
    buildAutoPullScript(options, { invocationLog, argumentLog, marker }).join("\n"),
    { mode: 0o755 },
  );
  await chmod(executable, 0o755);
  await symlink(executable, join(binDirectory, "nono"));

  return {
    root,
    binDirectory,
    executable,
    invocationLog,
    marker,
    openCodeRuntimeDirectory,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

function buildAutoPullScript(
  options: AutoPullFixtureOptions,
  paths: { readonly invocationLog: string; readonly argumentLog: string; readonly marker: string },
): string[] {
  const profileOutput = options.profileOutput ?? usableProfileDescription;
  const pullError = options.pullError ?? "registry unreachable";
  return [
    "#!/bin/sh",
    "PATH=/usr/bin:/bin",
    `{ printf 'call\\n'; i=0; for arg in "$@"; do printf '%s\\t%s\\n' "$i" "$arg"; i=$((i+1)); done; } >> '${paths.invocationLog}'`,
    `printf '%s\\n' "$@" > '${paths.argumentLog}'`,
    'case "$1" in',
    "  profile)",
    `    if [ -f '${paths.marker}' ]; then printf '%s' '${profileOutput}'; exit 0; fi`,
    "    printf '%s' 'nono: Profile not found: nolabs-ai/opencode' >&2; exit 1",
    "    ;;",
    "  pull)",
    ...buildPullScriptLines(options, paths.marker, pullError),
    "    ;;",
    "esac",
    "printf '%s' 'unexpected nono command' >&2",
    "exit 1",
  ];
}

function buildPullScriptLines(
  options: AutoPullFixtureOptions,
  marker: string,
  pullError: string,
): string[] {
  const sleep =
    options.pullSleepMilliseconds === undefined
      ? []
      : [`    sleep ${options.pullSleepMilliseconds / 1000}`];
  const resultLines =
    options.pullResult === "fail"
      ? [`    printf '%s' '${pullError}' >&2; exit 1`]
      : [`    : > '${marker}'; exit 0`];
  return [...sleep, ...resultLines];
}

async function readInvocations(path: string): Promise<string[][]> {
  const contents = await readFile(path, "utf8");
  return contents
    .trimEnd()
    .split("call\n")
    .filter((block) => block !== "")
    .map((block) =>
      block
        .trimEnd()
        .split("\n")
        .map((line) => line.slice(line.indexOf("\t") + 1)),
    );
}

function grantedDirectories(launch: readonly string[]): string[] {
  const directories: string[] = [];
  for (let index = 0; index < launch.length - 1; index += 1) {
    if (launch[index] === "--allow" || launch[index] === "--read") {
      directories.push(launch[index + 1]);
    }
  }
  return directories;
}

function argumentsAfter(launch: readonly string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < launch.length - 1; index += 1) {
    if (launch[index] === flag) values.push(launch[index + 1]);
  }
  return values;
}

function buildExpectedLaunchVector(
  executable: string,
  scope: DirectoryPath,
  openCodeRuntimeDirectory: DirectoryPath,
  gitArguments: readonly string[] = [],
  gitHubCliArguments: readonly string[] = [],
): readonly string[] {
  return [
    executable,
    "run",
    "--silent",
    "--profile",
    "nolabs-ai/opencode",
    "--workdir",
    scope,
    "--allow",
    scope,
    "--allow",
    "/tmp",
    "--read",
    openCodeRuntimeDirectory,
    ...gitArguments,
    ...gitHubCliArguments,
    "--",
  ];
}

test("discovering nono on the daemon PATH yields its canonical absolute path", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.equal(launch[0], await realpath(fixture.executable));
    assert.notEqual(launch[0], join(fixture.binDirectory, "nono"));
  } finally {
    await fixture.cleanup();
  }
});

test("checking the official OpenCode profile runs nono profile show", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.deepEqual(await readArgumentLog(fixture.argumentLog), [
      "profile",
      "show",
      "nolabs-ai/opencode",
      "--json",
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a launch with the OpenCode Playwright profile still checks that the official pack is installed", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const profile = await writeOpenCodePlaywrightProfile(
      await resolveDirectoryPath(fixture.root, "Paseo home directory"),
    );

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.deepEqual(argumentsAfter(launch, "--profile"), [profile]);
    assert.deepEqual(await readArgumentLog(fixture.argumentLog), [
      "profile",
      "show",
      "nolabs-ai/opencode",
      "--json",
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("the OpenCode launch vector keeps each path as one literal argument", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  const scopeDirectory = join(fixture.root, "work tree $draft; & cache");
  try {
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );
    const executable = await realpath(fixture.executable);

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(executable, scope, fixture.openCodeRuntimeDirectory),
    );
    assert.deepEqual(grantedDirectories(launch), [scope, "/tmp", fixture.openCodeRuntimeDirectory]);
  } finally {
    await fixture.cleanup();
  }
});

test("a Docker client configuration directory is an --allow grant and each Docker CLI plugin file a --read-file grant", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const configurationDirectory = join(fixture.root, "docker-config");
    await mkdir(configurationDirectory, { recursive: true });
    const dockerClientConfigurationDirectory = await resolveDirectoryPath(
      configurationDirectory,
      "Docker client configuration directory",
    );
    const composeFile = join(fixture.root, "docker-compose");
    const buildxFile = join(fixture.root, "docker-buildx");
    await writeFile(composeFile, "#!/bin/sh\n", { mode: 0o755 });
    await writeFile(buildxFile, "#!/bin/sh\n", { mode: 0o755 });
    const dockerCliPluginFiles = [
      await resolveFilePath(composeFile, "Docker CLI plugin"),
      await resolveFilePath(buildxFile, "Docker CLI plugin"),
    ];

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory,
        dockerCliPluginFiles,
      }),
    );

    assert.ok(argumentsAfter(launch, "--allow").includes(dockerClientConfigurationDirectory));
    assert.ok(!argumentsAfter(launch, "--read").includes(dockerClientConfigurationDirectory));
    assert.deepEqual(argumentsAfter(launch, "--read-file"), dockerCliPluginFiles);
  } finally {
    await fixture.cleanup();
  }
});

test("a linked worktree launch grants write access to its git common directory", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const linked = await createLinkedGitDirectories(fixture.root);

    const launch = await launchWithGitDirectories(fixture, scope, linked.gitDirectories);

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
        ["--allow", linked.gitCommonDirectory],
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory without a commondir file launches with read access to it only", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const linked = await createLinkedGitDirectories(fixture.root);

    const launch = await launchWithGitDirectories(fixture, scope, {
      worktree: "main",
      gitDirectory: linked.gitDirectory,
    });

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
        ["--read", linked.gitDirectory],
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("git directories inside the workspace launch without git grants", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const linked = await createLinkedGitDirectories(fixture.root);

    const launch = await launchWithGitDirectories(fixture, scope, linked.gitDirectories);

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory inside the workspace still launches with write access to its git common directory", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const linked = await createLinkedGitDirectories(fixture.root);
    const scope = await resolveDirectoryPath(
      join(linked.gitCommonDirectory, "worktrees"),
      "agent working directory",
    );

    const launch = await launchWithGitDirectories(fixture, scope, linked.gitDirectories);

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
        ["--allow", linked.gitCommonDirectory],
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace without git directories keeps the launch vector unchanged", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

async function createGitHubCliConfigurationDirectory(root: string): Promise<DirectoryPath> {
  const directory = join(root, "github cli $draft; & cache");
  await mkdir(directory, { recursive: true });
  return resolveDirectoryPath(directory, "GitHub CLI configuration directory");
}

test("a launch with a GitHub CLI configuration directory grants read access to it", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const gitHubCliConfigurationDirectory = await createGitHubCliConfigurationDirectory(
      fixture.root,
    );

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
        [],
        ["--read", gitHubCliConfigurationDirectory],
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a GitHub CLI configuration directory inside the workspace launches without a read grant for it", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    // The workspace grant already covers the directory (for example GH_CONFIG_DIR pointing into
    // the repository), so a separate read grant would be redundant.
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const gitHubCliConfigurationDirectory = await createGitHubCliConfigurationDirectory(
      fixture.root,
    );

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a missing nono installation prevents an OpenCode launch", async () => {
  const fixture = await createFixture();
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    await assert.rejects(
      withPluginEnvironment({ PATH: join(fixture.root, "empty-bin") }, () =>
        buildNonoLaunchCommand({
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        }),
      ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /nono was not found on the daemon PATH/i);
        assert.match(error.message, /install nono/i);
        return true;
      },
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a failing nono profile check prevents an OpenCode launch", async () => {
  const fixture = await createFixture({
    stderr: "profile not found",
    exitCode: 1,
  });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    await assert.rejects(
      withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
        buildNonoLaunchCommand({
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        }),
      ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /nolabs-ai\/opencode/i);
        assert.match(error.message, /nono pull nolabs-ai\/opencode/i);
        return true;
      },
    );
  } finally {
    await fixture.cleanup();
  }
});

test("an unparsable profile description prevents an OpenCode launch", async () => {
  const fixture = await createFixture({ stdout: "not json" });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    await assert.rejects(
      withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
        buildNonoLaunchCommand({
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        }),
      ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /unusable description/i);
        assert.match(error.message, /nono pull nolabs-ai\/opencode/i);
        return true;
      },
    );
  } finally {
    await fixture.cleanup();
  }
});

test("an unresolved profile description prevents an OpenCode launch", async () => {
  const fixture = await createFixture({
    stdout: JSON.stringify({ name: "opencode", description: "OpenCode" }),
  });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    await assert.rejects(
      withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
        buildNonoLaunchCommand({
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        }),
      ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /unusable description/i);
        return true;
      },
    );
  } finally {
    await fixture.cleanup();
  }
});

test("cancelling an OpenCode launch stops the prerequisite check", async () => {
  const fixture = await createFixture({
    stdout: usableProfileDescription,
    sleepMilliseconds: 5000,
  });
  const controller = new AbortController();
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const launch = withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand(
        {
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        },
        { signal: controller.signal },
      ),
    );
    setTimeout(() => controller.abort(), 100);

    await assert.rejects(launch, (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, "AbortError");
      return true;
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a missing official pack is pulled and rechecked before the launch of a supported provider", async () => {
  const fixture = await createAutoPullFixture();
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
      ["pull", "nolabs-ai/opencode"],
      ["profile", "show", "nolabs-ai/opencode", "--json"],
    ]);
    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("an installed official pack is not pulled", async () => {
  const fixture = await createAutoPullFixture({ installedInitially: true });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile: OPENCODE_PACK,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a failed automatic pull refuses the launch with a manual repair action", async () => {
  const fixture = await createAutoPullFixture({ pullResult: "fail" });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    await assert.rejects(
      withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
        buildNonoLaunchCommand({
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        }),
      ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /automatic pull/i);
        assert.match(error.message, /registry unreachable/);
        assert.match(error.message, /nono pull nolabs-ai\/opencode/);
        return true;
      },
    );
    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
      ["pull", "nolabs-ai/opencode"],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent openings of a supported provider share one automatic pack pull", async () => {
  const fixture = await createAutoPullFixture({ pullSleepMilliseconds: 1000 });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    const launches = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      Promise.all([
        buildNonoLaunchCommand({
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        }),
        buildNonoLaunchCommand({
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        }),
      ]),
    );

    assert.equal(launches.length, 2);
    const invocations = await readInvocations(fixture.invocationLog);
    assert.equal(invocations.filter((invocation) => invocation[0] === "pull").length, 1);
  } finally {
    await fixture.cleanup();
  }
});

test("cancelling during the automatic pack pull stops the prerequisite check", async () => {
  const fixture = await createAutoPullFixture({ pullSleepMilliseconds: 5000 });
  const controller = new AbortController();
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const launch = withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand(
        {
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        },
        { signal: controller.signal },
      ),
    );
    setTimeout(() => controller.abort(), 100);

    await assert.rejects(launch, (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, "AbortError");
      return true;
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an installed but unusable profile is not pulled", async () => {
  const fixture = await createAutoPullFixture({
    installedInitially: true,
    profileOutput: "not json",
  });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    await assert.rejects(
      withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
        buildNonoLaunchCommand({
          scope,
          profile: OPENCODE_PACK,
          openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
          gitDirectories: null,
          gitHubCliConfigurationDirectory: null,
          dockerProxySocketPath: null,
          buildxDirectory: null,
          dockerClientConfigurationDirectory: null,
          dockerCliPluginFiles: [],
        }),
      ),
      /unusable description/i,
    );
    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

// Compile-time contract: `pnpm run typecheck` must reject an unchecked SDK directory string in
// either named directory field. Each expectation isolates one field so an unrelated argument-shape
// error cannot stand in for the directory contract.
function assertUncheckedScopeStringIsRejected(directory: string): void {
  void buildNonoLaunchCommand({
    // @ts-expect-error Raw scope strings must be validated with resolveDirectoryPath.
    scope: directory,
    profile: OPENCODE_PACK,
    openCodeRuntimeDirectory: directory as DirectoryPath,
    gitDirectories: null,
    gitHubCliConfigurationDirectory: null,
    dockerProxySocketPath: null,
    buildxDirectory: null,
    dockerClientConfigurationDirectory: null,
    dockerCliPluginFiles: [],
  });
}

function assertUncheckedOpenCodeRuntimeStringIsRejected(directory: string): void {
  void buildNonoLaunchCommand({
    scope: directory as DirectoryPath,
    profile: OPENCODE_PACK,
    // @ts-expect-error Raw OpenCode runtime directory strings must be validated with resolveDirectoryPath.
    openCodeRuntimeDirectory: directory,
    gitDirectories: null,
    gitHubCliConfigurationDirectory: null,
    dockerProxySocketPath: null,
    buildxDirectory: null,
    dockerClientConfigurationDirectory: null,
    dockerCliPluginFiles: [],
  });
}

function assertUncheckedGitDirectoryStringIsRejected(directory: string): void {
  void buildNonoLaunchCommand({
    scope: directory as DirectoryPath,
    profile: OPENCODE_PACK,
    openCodeRuntimeDirectory: directory as DirectoryPath,
    gitDirectories: {
      worktree: "main",
      // @ts-expect-error Raw git directory strings must be validated with resolveDirectoryPath.
      gitDirectory: directory,
    },
    gitHubCliConfigurationDirectory: null,
    dockerProxySocketPath: null,
    buildxDirectory: null,
    dockerClientConfigurationDirectory: null,
    dockerCliPluginFiles: [],
  });
}

function assertUncheckedGitHubCliConfigurationStringIsRejected(directory: string): void {
  void buildNonoLaunchCommand({
    scope: directory as DirectoryPath,
    profile: OPENCODE_PACK,
    openCodeRuntimeDirectory: directory as DirectoryPath,
    gitDirectories: null,
    // @ts-expect-error Raw GitHub CLI configuration directory strings must be validated with resolveDirectoryPath.
    gitHubCliConfigurationDirectory: directory,
    dockerProxySocketPath: null,
    buildxDirectory: null,
    dockerClientConfigurationDirectory: null,
    dockerCliPluginFiles: [],
  });
}
