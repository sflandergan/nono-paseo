import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findNonoExecutable } from "../../../src/runtime-security/profile-application/nono-executable.ts";
import { withPluginEnvironment } from "./plugin-environment.ts";

/** The nono executable lookup on the Paseo daemon's PATH. */

const fixtureParent = join(tmpdir(), "nono-paseo");

interface NonoExecutableFixture {
  readonly root: string;
  readonly binDirectory: string;
  readonly executable: string;
  cleanup(): Promise<void>;
}

async function createFixture(): Promise<NonoExecutableFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(fixtureParent, "nono-executable-"));
  const binDirectory = join(root, "bin");
  await mkdir(binDirectory, { recursive: true });
  const executable = join(root, "nono");
  await writeFile(executable, "#!/bin/sh\n", { mode: 0o755 });
  await symlink(executable, join(binDirectory, "nono"));
  return {
    root,
    binDirectory,
    executable,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("discovering nono on the daemon PATH yields its canonical absolute path", async () => {
  const fixture = await createFixture();
  try {
    const nonoExecutable = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      findNonoExecutable(),
    );

    assert.equal(nonoExecutable, await realpath(fixture.executable));
    assert.notEqual(nonoExecutable, join(fixture.binDirectory, "nono"));
  } finally {
    await fixture.cleanup();
  }
});

test("nono missing from the daemon PATH is reported with the action to install it", async () => {
  const fixture = await createFixture();
  try {
    await assert.rejects(
      withPluginEnvironment({ PATH: join(fixture.root, "empty-bin") }, () => findNonoExecutable()),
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
