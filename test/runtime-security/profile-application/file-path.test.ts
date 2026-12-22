import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type FilePath,
  resolveFilePath,
} from "../../../src/runtime-security/profile-application/file-path.ts";

/** Resolving canonical regular file paths and naming file roles in diagnostics. */

const fixtureParent = join(tmpdir(), "nono-paseo");

async function createFixture(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "file-path-"));
  return {
    root,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("a regular file behind a symlink resolves to its canonical real path", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const file = join(root, "docker-compose");
    const link = join(root, "docker-compose-link");
    await writeFile(file, "#!/bin/sh\n", { mode: 0o755 });
    await symlink(file, link);

    const resolved = await resolveFilePath(link, "Docker CLI plugin");

    assert.equal(resolved, await realpath(file));
  } finally {
    await cleanup();
  }
});

test("a relative file path is rejected with its file role", async () => {
  await assert.rejects(resolveFilePath("relative/file", "Docker CLI plugin"), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /Docker CLI plugin/i);
    assert.match(error.message, /absolute/i);
    return true;
  });
});

test("a missing file is rejected with its file role", async () => {
  const { root, cleanup } = await createFixture();
  try {
    await assert.rejects(
      resolveFilePath(join(root, "missing"), "Docker CLI plugin"),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Docker CLI plugin/i);
        assert.match(error.message, /does not exist/i);
        return true;
      },
    );
  } finally {
    await cleanup();
  }
});

test("a directory is rejected as not a file", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const directory = join(root, "plugins");
    await mkdir(directory);

    await assert.rejects(resolveFilePath(directory, "Docker CLI plugin"), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Docker CLI plugin/i);
      assert.match(error.message, /not a file/i);
      return true;
    });
  } finally {
    await cleanup();
  }
});

// Compile-time contract: `pnpm run typecheck` must reject an unchecked file path string.
function assertUncheckedFileStringIsRejected(file: string): void {
  // @ts-expect-error Raw file strings must pass through resolveFilePath.
  const unchecked: FilePath = file;
  void unchecked;
}
