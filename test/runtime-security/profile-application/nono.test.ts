import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import {
  type FilePath,
  resolveFilePath,
} from "../../../src/runtime-security/profile-application/file-path.ts";
import type { GitDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";
import { buildNonoLaunchCommand } from "../../../src/runtime-security/profile-application/nono.ts";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { writeOpenCodePlaywrightProfile } from "../../../src/runtime-security/profile-application/opencode-playwright-profile-file.ts";

/** The nono launch arguments for an OpenCode agent. */

const fixtureParent = join(tmpdir(), "nono-paseo");

interface NonoFixture {
  readonly root: string;
  readonly executable: string;
  readonly openCodeRuntimeDirectory: DirectoryPath;
  cleanup(): Promise<void>;
}

async function createFixture(): Promise<NonoFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(fixtureParent, "nono-"));
  const executablePath = join(root, "nono");
  await writeFile(executablePath, "");
  const executable = await realpath(executablePath);
  const openCodeRuntimeDirectory = await createOpenCodeRuntimeDirectory(root);
  return {
    root,
    executable,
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
  return buildNonoLaunchCommand({
    nonoExecutable: fixture.executable as FilePath,
    scope,
    profile: OPENCODE_PACK,
    openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
    gitDirectories,
    gitHubCliConfigurationDirectory: null,
    dockerProxySocketPath: null,
    buildxDirectory: null,
    dockerClientConfigurationDirectory: null,
    dockerCliPluginFiles: [],
  });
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

test("a launch names the OpenCode Playwright profile file prepared for it", async () => {
  const fixture = await createFixture();
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const profile = await writeOpenCodePlaywrightProfile(
      await resolveDirectoryPath(fixture.root, "Paseo home directory"),
    );

    const launch = buildNonoLaunchCommand({
      nonoExecutable: fixture.executable as FilePath,
      scope,
      profile,
      openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
      gitDirectories: null,
      gitHubCliConfigurationDirectory: null,
      dockerProxySocketPath: null,
      buildxDirectory: null,
      dockerClientConfigurationDirectory: null,
      dockerCliPluginFiles: [],
    });

    assert.deepEqual(argumentsAfter(launch, "--profile"), [profile]);
  } finally {
    await fixture.cleanup();
  }
});

test("the OpenCode launch vector keeps each path as one literal argument", async () => {
  const fixture = await createFixture();
  const scopeDirectory = join(fixture.root, "work tree $draft; & cache");
  try {
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const launch = buildNonoLaunchCommand({
      nonoExecutable: fixture.executable as FilePath,
      scope,
      profile: OPENCODE_PACK,
      openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
      gitDirectories: null,
      gitHubCliConfigurationDirectory: null,
      dockerProxySocketPath: null,
      buildxDirectory: null,
      dockerClientConfigurationDirectory: null,
      dockerCliPluginFiles: [],
    });

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(fixture.executable, scope, fixture.openCodeRuntimeDirectory),
    );
    assert.deepEqual(grantedDirectories(launch), [scope, "/tmp", fixture.openCodeRuntimeDirectory]);
  } finally {
    await fixture.cleanup();
  }
});

test("a Docker client configuration directory is an --allow grant and each Docker CLI plugin file a --read-file grant", async () => {
  const fixture = await createFixture();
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

    const launch = buildNonoLaunchCommand({
      nonoExecutable: fixture.executable as FilePath,
      scope,
      profile: OPENCODE_PACK,
      openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
      gitDirectories: null,
      gitHubCliConfigurationDirectory: null,
      dockerProxySocketPath: null,
      buildxDirectory: null,
      dockerClientConfigurationDirectory,
      dockerCliPluginFiles,
    });

    assert.ok(argumentsAfter(launch, "--allow").includes(dockerClientConfigurationDirectory));
    assert.ok(!argumentsAfter(launch, "--read").includes(dockerClientConfigurationDirectory));
    assert.deepEqual(argumentsAfter(launch, "--read-file"), dockerCliPluginFiles);
  } finally {
    await fixture.cleanup();
  }
});

test("a linked worktree launch grants write access to its git common directory", async () => {
  const fixture = await createFixture();
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const linked = await createLinkedGitDirectories(fixture.root);

    const launch = launchWithGitDirectories(fixture, scope, linked.gitDirectories);

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(fixture.executable, scope, fixture.openCodeRuntimeDirectory, [
        "--allow",
        linked.gitCommonDirectory,
      ]),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory without a commondir file launches with read access to it only", async () => {
  const fixture = await createFixture();
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const linked = await createLinkedGitDirectories(fixture.root);

    const launch = launchWithGitDirectories(fixture, scope, {
      worktree: "main",
      gitDirectory: linked.gitDirectory,
    });

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(fixture.executable, scope, fixture.openCodeRuntimeDirectory, [
        "--read",
        linked.gitDirectory,
      ]),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("git directories inside the workspace launch without git grants", async () => {
  const fixture = await createFixture();
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const linked = await createLinkedGitDirectories(fixture.root);

    const launch = launchWithGitDirectories(fixture, scope, linked.gitDirectories);

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(fixture.executable, scope, fixture.openCodeRuntimeDirectory),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory inside the workspace still launches with write access to its git common directory", async () => {
  const fixture = await createFixture();
  try {
    const linked = await createLinkedGitDirectories(fixture.root);
    const scope = await resolveDirectoryPath(
      join(linked.gitCommonDirectory, "worktrees"),
      "agent working directory",
    );

    const launch = launchWithGitDirectories(fixture, scope, linked.gitDirectories);

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(fixture.executable, scope, fixture.openCodeRuntimeDirectory, [
        "--allow",
        linked.gitCommonDirectory,
      ]),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace without git directories keeps the launch vector unchanged", async () => {
  const fixture = await createFixture();
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    const launch = buildNonoLaunchCommand({
      nonoExecutable: fixture.executable as FilePath,
      scope,
      profile: OPENCODE_PACK,
      openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
      gitDirectories: null,
      gitHubCliConfigurationDirectory: null,
      dockerProxySocketPath: null,
      buildxDirectory: null,
      dockerClientConfigurationDirectory: null,
      dockerCliPluginFiles: [],
    });

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(fixture.executable, scope, fixture.openCodeRuntimeDirectory),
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
  const fixture = await createFixture();
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const gitHubCliConfigurationDirectory = await createGitHubCliConfigurationDirectory(
      fixture.root,
    );

    const launch = buildNonoLaunchCommand({
      nonoExecutable: fixture.executable as FilePath,
      scope,
      profile: OPENCODE_PACK,
      openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
      gitDirectories: null,
      gitHubCliConfigurationDirectory,
      dockerProxySocketPath: null,
      buildxDirectory: null,
      dockerClientConfigurationDirectory: null,
      dockerCliPluginFiles: [],
    });

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        fixture.executable,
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
  const fixture = await createFixture();
  try {
    // The workspace grant already covers the directory (for example GH_CONFIG_DIR pointing into
    // the repository), so a separate read grant would be redundant.
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const gitHubCliConfigurationDirectory = await createGitHubCliConfigurationDirectory(
      fixture.root,
    );

    const launch = buildNonoLaunchCommand({
      nonoExecutable: fixture.executable as FilePath,
      scope,
      profile: OPENCODE_PACK,
      openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
      gitDirectories: null,
      gitHubCliConfigurationDirectory,
      dockerProxySocketPath: null,
      buildxDirectory: null,
      dockerClientConfigurationDirectory: null,
      dockerCliPluginFiles: [],
    });

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(fixture.executable, scope, fixture.openCodeRuntimeDirectory),
    );
  } finally {
    await fixture.cleanup();
  }
});

// Compile-time contract: `pnpm run typecheck` must reject an unchecked SDK directory string in
// either named directory field. Each expectation isolates one field so an unrelated argument-shape
// error cannot stand in for the directory contract.
function assertUncheckedScopeStringIsRejected(directory: string): void {
  void buildNonoLaunchCommand({
    nonoExecutable: directory as FilePath,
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
    nonoExecutable: directory as FilePath,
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
    nonoExecutable: directory as FilePath,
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
    nonoExecutable: directory as FilePath,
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
