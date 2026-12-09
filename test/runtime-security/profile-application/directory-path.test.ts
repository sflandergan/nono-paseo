import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type DirectoryPath,
  isWithinDirectory,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

async function createFixture(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "directory-path-"));
  return {
    root,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("an existing directory resolves to its canonical absolute path", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const directory = join(root, "project");
    await mkdir(directory, { recursive: true });

    const resolved = await resolveDirectoryPath(directory, "workspace directory");

    assert.equal(resolved, await realpath(directory));
  } finally {
    await cleanup();
  }
});

test("canonical aliases and symlinks resolve to the same directory", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const directory = join(root, "project");
    const alias = join(directory, "src", "..");
    const link = join(root, "project-link");
    await mkdir(join(directory, "src"), { recursive: true });
    await symlink(directory, link);

    const resolved = await resolveDirectoryPath(directory, "workspace directory");
    const resolvedAlias = await resolveDirectoryPath(alias, "workspace directory");
    const resolvedLink = await resolveDirectoryPath(link, "workspace directory");

    assert.equal(resolvedAlias, resolved);
    assert.equal(resolvedLink, resolved);
  } finally {
    await cleanup();
  }
});

test("a file in place of a directory is rejected with its directory role", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const file = join(root, "notes.txt");
    await writeFile(file, "not a directory");

    await assert.rejects(resolveDirectoryPath(file, "workspace directory"), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /workspace directory/i);
      assert.match(error.message, /not a directory/i);
      return true;
    });
  } finally {
    await cleanup();
  }
});

test("a missing directory is rejected with its directory role", async () => {
  const { root, cleanup } = await createFixture();
  try {
    await assert.rejects(
      resolveDirectoryPath(join(root, "missing"), "agent working directory"),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /agent working directory/i);
        assert.match(error.message, /does not exist/i);
        return true;
      },
    );
  } finally {
    await cleanup();
  }
});

test("a relative directory is rejected with its directory role", async () => {
  const { root, cleanup } = await createFixture();
  try {
    await assert.rejects(
      resolveDirectoryPath("relative/directory", "agent working directory"),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /agent working directory/i);
        assert.match(error.message, /absolute/i);
        return true;
      },
    );
    assert.ok(root);
  } finally {
    await cleanup();
  }
});

test("a directory is within itself", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const directory = join(root, "project");
    await mkdir(directory, { recursive: true });
    const scope = await resolveDirectoryPath(directory, "workspace directory");

    assert.equal(isWithinDirectory({ scope, candidate: scope }), true);
  } finally {
    await cleanup();
  }
});

test("an inside child named with two leading dots is within its scope", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const scope = join(root, "project");
    const candidate = join(scope, "..cache");
    await mkdir(candidate, { recursive: true });

    assert.equal(
      isWithinDirectory({
        scope: await resolveDirectoryPath(scope, "workspace directory"),
        candidate: await resolveDirectoryPath(candidate, "agent working directory"),
      }),
      true,
    );
  } finally {
    await cleanup();
  }
});

test("a sibling sharing a textual prefix is outside its scope", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const scope = join(root, "project");
    const candidate = join(root, "project-other");
    await mkdir(scope, { recursive: true });
    await mkdir(candidate, { recursive: true });

    assert.equal(
      isWithinDirectory({
        scope: await resolveDirectoryPath(scope, "workspace directory"),
        candidate: await resolveDirectoryPath(candidate, "agent working directory"),
      }),
      false,
    );
  } finally {
    await cleanup();
  }
});

test("a symlink resolving outside its scope is outside", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const scope = join(root, "project");
    const outside = join(root, "outside");
    await mkdir(scope, { recursive: true });
    await mkdir(outside, { recursive: true });
    await symlink(outside, join(scope, "escape"));

    assert.equal(
      isWithinDirectory({
        scope: await resolveDirectoryPath(scope, "workspace directory"),
        candidate: await resolveDirectoryPath(join(scope, "escape"), "agent working directory"),
      }),
      false,
    );
  } finally {
    await cleanup();
  }
});

// Compile-time contract: `pnpm run typecheck` must reject an unchecked SDK directory string.
function assertUncheckedDirectoryStringIsRejected(directory: string): void {
  // @ts-expect-error Raw directory strings must pass through resolveDirectoryPath.
  const unchecked: DirectoryPath = directory;
  void unchecked;
}
