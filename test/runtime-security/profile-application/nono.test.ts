import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import { buildNonoLaunchCommand } from "../../../src/runtime-security/profile-application/nono.ts";
import { withPluginEnvironment } from "./plugin-environment.ts";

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
  readonly generatedOpenCodeRuntimeDirectory: DirectoryPath;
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
  const generatedOpenCodeRuntimeDirectory = await createGeneratedRuntimeDirectory(root);

  const lines = [
    "#!/bin/sh",
    "PATH=/usr/bin:/bin",
    `printf '%s\\n' "$@" > '${argumentLog}'`,
  ];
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
    generatedOpenCodeRuntimeDirectory,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function createGeneratedRuntimeDirectory(root: string): Promise<DirectoryPath> {
  const paseoHome = join(root, "Paseo Home $draft; & cache");
  const generatedRuntimeDirectory = join(paseoHome, "runtime", "opencode");
  await mkdir(generatedRuntimeDirectory, { recursive: true });
  return resolveDirectoryPath(generatedRuntimeDirectory, "generated OpenCode runtime directory");
}

async function readArgumentLog(path: string): Promise<string[]> {
  const contents = await readFile(path, "utf8");
  return contents.trimEnd().split("\n");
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

function buildExpectedLaunchVector(
  executable: string,
  scope: DirectoryPath,
  generatedOpenCodeRuntimeDirectory: DirectoryPath,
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
    generatedOpenCodeRuntimeDirectory,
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
        generatedOpenCodeRuntimeDirectory: fixture.generatedOpenCodeRuntimeDirectory,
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
        generatedOpenCodeRuntimeDirectory: fixture.generatedOpenCodeRuntimeDirectory,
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

test("the OpenCode launch vector keeps each path as one literal argument", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  const scopeDirectory = join(fixture.root, "work tree $draft; & cache");
  try {
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        generatedOpenCodeRuntimeDirectory: fixture.generatedOpenCodeRuntimeDirectory,
      }),
    );
    const executable = await realpath(fixture.executable);

    assert.equal(
      launch.includes("--read"),
      true,
      "the launch must grant the generated OpenCode runtime directory read access",
    );
    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        executable,
        scope,
        fixture.generatedOpenCodeRuntimeDirectory,
      ),
    );
    assert.deepEqual(grantedDirectories(launch), [
      scope,
      "/tmp",
      fixture.generatedOpenCodeRuntimeDirectory,
    ]);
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
          generatedOpenCodeRuntimeDirectory: fixture.generatedOpenCodeRuntimeDirectory,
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
          generatedOpenCodeRuntimeDirectory: fixture.generatedOpenCodeRuntimeDirectory,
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
          generatedOpenCodeRuntimeDirectory: fixture.generatedOpenCodeRuntimeDirectory,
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
          generatedOpenCodeRuntimeDirectory: fixture.generatedOpenCodeRuntimeDirectory,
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
        { scope, generatedOpenCodeRuntimeDirectory: fixture.generatedOpenCodeRuntimeDirectory },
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

// Compile-time contract: `pnpm run typecheck` must reject an unchecked SDK directory string in
// either named directory field. Each expectation isolates one field so an unrelated argument-shape
// error cannot stand in for the directory contract.
function assertUncheckedScopeStringIsRejected(directory: string): void {
  void buildNonoLaunchCommand({
    // @ts-expect-error Raw scope strings must be validated with resolveDirectoryPath.
    scope: directory,
    generatedOpenCodeRuntimeDirectory: directory as DirectoryPath,
  });
}

function assertUncheckedGeneratedRuntimeStringIsRejected(directory: string): void {
  void buildNonoLaunchCommand({
    scope: directory as DirectoryPath,
    // @ts-expect-error Raw generated runtime directory strings must be validated with resolveDirectoryPath.
    generatedOpenCodeRuntimeDirectory: directory,
  });
}
