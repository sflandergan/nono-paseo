import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";
import { resolveFilePath } from "../../../src/runtime-security/profile-application/file-path.ts";
import { checkOpenCodePack } from "../../../src/runtime-security/profile-application/opencode-pack.ts";

/** The official OpenCode pack check before a launch. */

const fixtureParent = join(tmpdir(), "nono-paseo");
const usableProfileDescription = JSON.stringify({
  name: "opencode",
  description: "OpenCode from an installed pack release",
  extends: null,
  filesystem: {},
  network: {},
  workdir: {},
});
const MISSING_PACK_MESSAGE =
  `The official OpenCode pack "nolabs-ai/opencode" is not installed. Run ` +
  `"nono pull nolabs-ai/opencode" on the Paseo daemon's host as the user that runs the daemon, ` +
  `then open the agent again. The pull can run pack hooks and change your OpenCode configuration.`;

interface NonoFixture {
  readonly executable: string;
  readonly argumentLog: string;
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
  await mkdir(executableDirectory, { recursive: true });
  const executable = join(executableDirectory, "nono");
  const argumentLog = join(root, "arguments.log");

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

  return {
    executable,
    argumentLog,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function readArgumentLog(path: string): Promise<string[]> {
  const contents = await readFile(path, "utf8");
  return contents.trimEnd().split("\n");
}

interface PackFixture {
  readonly executable: string;
  readonly invocationLog: string;
  install(): Promise<void>;
  cleanup(): Promise<void>;
}

interface PackFixtureOptions {
  readonly installedInitially?: boolean;
  readonly profileOutput?: string;
}

/**
 * A fake nono whose profile appears only after the official OpenCode pack is installed. Every
 * invocation is recorded so tests can distinguish a missing pack from a usable one and prove no
 * pull runs.
 */
async function createPackFixture(options: PackFixtureOptions = {}): Promise<PackFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "nono-pack-"));
  const executableDirectory = join(root, "real");
  await mkdir(executableDirectory, { recursive: true });
  const executable = join(executableDirectory, "nono");
  const invocationLog = join(root, "invocations.log");
  const marker = join(root, "pack-installed");
  if (options.installedInitially === true) {
    await writeFile(marker, "");
  }

  await writeFile(
    executable,
    buildPackScript(options.profileOutput ?? usableProfileDescription, {
      invocationLog,
      marker,
    }).join("\n"),
    { mode: 0o755 },
  );
  await chmod(executable, 0o755);

  return {
    executable,
    invocationLog,
    install: async () => {
      await writeFile(marker, "");
    },
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

function buildPackScript(
  profileOutput: string,
  paths: { readonly invocationLog: string; readonly marker: string },
): string[] {
  return [
    "#!/bin/sh",
    "PATH=/usr/bin:/bin",
    `{ printf 'call\\n'; i=0; for arg in "$@"; do printf '%s\\t%s\\n' "$i" "$arg"; i=$((i+1)); done; } >> '${paths.invocationLog}'`,
    'case "$1" in',
    "  profile)",
    `    if [ -f '${paths.marker}' ]; then printf '%s' '${profileOutput}'; exit 0; fi`,
    "    printf '%s' 'nono: Profile not found: nolabs-ai/opencode' >&2; exit 1",
    "    ;;",
    "esac",
    "printf '%s' 'unexpected nono command' >&2",
    "exit 1",
  ];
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

test("an installed official OpenCode pack passes the check without any other nono command", async () => {
  const fixture = await createPackFixture({ installedInitially: true });
  try {
    await checkOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
      deadline: hookDeadlineFrom(),
    });

    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a missing official OpenCode pack is refused with the manual pull command", async () => {
  const fixture = await createPackFixture();
  try {
    await assert.rejects(
      checkOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, MISSING_PACK_MESSAGE);
        return true;
      },
    );
    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("after a missing official OpenCode pack is refused, the check passes once the pack is installed", async () => {
  const fixture = await createPackFixture();
  try {
    const nonoExecutable = await resolveFilePath(fixture.executable, "nono executable");
    await assert.rejects(
      checkOpenCodePack(nonoExecutable, { deadline: hookDeadlineFrom() }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, MISSING_PACK_MESSAGE);
        return true;
      },
    );

    await fixture.install();
    await checkOpenCodePack(nonoExecutable, { deadline: hookDeadlineFrom() });

    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
      ["profile", "show", "nolabs-ai/opencode", "--json"],
    ]);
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
    await assert.rejects(
      checkOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /nolabs-ai\/opencode/i);
        assert.match(error.message, /is unavailable: profile not found/);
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
    await assert.rejects(
      checkOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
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
    await assert.rejects(
      checkOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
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
    const check = checkOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
      deadline: hookDeadlineFrom(),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 100);

    await assert.rejects(check, (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, "AbortError");
      return true;
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an opening that is out of time is refused before nono runs", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    await assert.rejects(
      checkOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: Date.now() - 1,
      }),
      {
        message:
          "The nono prerequisite check exceeded Paseo's 30-second hook budget. Retry the opening.",
      },
    );
    await assert.rejects(stat(fixture.argumentLog), { code: "ENOENT" });
  } finally {
    await fixture.cleanup();
  }
});

test("an installed but unusable official OpenCode profile is refused and no other nono command runs", async () => {
  const fixture = await createPackFixture({
    installedInitially: true,
    profileOutput: "not json",
  });
  try {
    await assert.rejects(
      checkOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
      /unusable description/i,
    );
    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
    ]);
  } finally {
    await fixture.cleanup();
  }
});
