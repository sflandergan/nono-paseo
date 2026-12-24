import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";
import { resolveFilePath } from "../../../src/runtime-security/profile-application/file-path.ts";
import { ensureOpenCodePack } from "../../../src/runtime-security/profile-application/opencode-pack.ts";

/** The official OpenCode pack check and automatic pull before a launch. */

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

interface AutoPullFixture {
  readonly executable: string;
  readonly invocationLog: string;
  cleanup(): Promise<void>;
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
  await mkdir(executableDirectory, { recursive: true });
  const executable = join(executableDirectory, "nono");
  const invocationLog = join(root, "invocations.log");
  const argumentLog = join(root, "arguments.log");
  const marker = join(root, "pack-installed");
  if (options.installedInitially === true) {
    await writeFile(marker, "");
  }

  await writeFile(
    executable,
    buildAutoPullScript(options, { invocationLog, argumentLog, marker }).join("\n"),
    { mode: 0o755 },
  );
  await chmod(executable, 0o755);

  return {
    executable,
    invocationLog,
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

test("checking the official OpenCode profile runs nono profile show", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    await ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
      deadline: hookDeadlineFrom(),
    });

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

test("a failing nono profile check prevents an OpenCode launch", async () => {
  const fixture = await createFixture({
    stderr: "profile not found",
    exitCode: 1,
  });
  try {
    await assert.rejects(
      ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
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
    await assert.rejects(
      ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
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
      ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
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
    const check = ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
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

test("a missing official pack is pulled and rechecked before the launch of a supported provider", async () => {
  const fixture = await createAutoPullFixture();
  try {
    await ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
      deadline: hookDeadlineFrom(),
    });

    assert.deepEqual(await readInvocations(fixture.invocationLog), [
      ["profile", "show", "nolabs-ai/opencode", "--json"],
      ["pull", "nolabs-ai/opencode"],
      ["profile", "show", "nolabs-ai/opencode", "--json"],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("an installed official pack is not pulled", async () => {
  const fixture = await createAutoPullFixture({ installedInitially: true });
  try {
    await ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
      deadline: hookDeadlineFrom(),
    });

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
    await assert.rejects(
      ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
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
    await Promise.all([
      ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
      ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
        deadline: hookDeadlineFrom(),
      }),
    ]);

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
    const check = ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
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

test("an installed but unusable profile is not pulled", async () => {
  const fixture = await createAutoPullFixture({
    installedInitially: true,
    profileOutput: "not json",
  });
  try {
    await assert.rejects(
      ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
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
