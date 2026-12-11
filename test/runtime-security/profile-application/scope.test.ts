import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveDirectoryPath } from "../../../src/runtime-security/profile-application/directory-path.ts";
import { resolveWorkspaceScope } from "../../../src/runtime-security/profile-application/scope.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

async function createFixture(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "scope-"));
  return {
    root,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("a local project workspace scopes the profile to its workspace directory", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const workspace = join(root, "project");
    const requested = join(workspace, "packages", "app");
    await mkdir(requested, { recursive: true });

    const scope = resolveWorkspaceScope({
      workspaceDirectory: await resolveDirectoryPath(workspace, "workspace directory"),
      requestedDirectory: await resolveDirectoryPath(requested, "agent working directory"),
    });

    assert.equal(scope, await realpath(workspace));
  } finally {
    await cleanup();
  }
});

test("a worktree workspace scopes the profile to the worktree directory", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const sourceCheckout = join(root, "source");
    const worktree = join(root, "worktrees", "agent");
    await mkdir(sourceCheckout, { recursive: true });
    await mkdir(worktree, { recursive: true });

    const scope = resolveWorkspaceScope({
      workspaceDirectory: await resolveDirectoryPath(worktree, "workspace directory"),
      requestedDirectory: await resolveDirectoryPath(worktree, "agent working directory"),
    });

    assert.equal(scope, await realpath(worktree));
    assert.notEqual(scope, await realpath(sourceCheckout));
  } finally {
    await cleanup();
  }
});

test("a standalone agent scopes the profile to its requested directory", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const requested = join(root, "standalone");
    await mkdir(requested, { recursive: true });

    const scope = resolveWorkspaceScope({
      workspaceDirectory: null,
      requestedDirectory: await resolveDirectoryPath(requested, "agent working directory"),
    });

    assert.equal(scope, await realpath(requested));
  } finally {
    await cleanup();
  }
});

test("a requested directory outside its workspace is rejected", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const workspace = join(root, "project");
    const requested = join(root, "project-other");
    await mkdir(workspace, { recursive: true });
    await mkdir(requested, { recursive: true });
    const workspaceDirectory = await resolveDirectoryPath(workspace, "workspace directory");
    const requestedDirectory = await resolveDirectoryPath(requested, "agent working directory");

    assert.throws(
      () => resolveWorkspaceScope({ workspaceDirectory, requestedDirectory }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /outside/i);
        return true;
      },
    );
  } finally {
    await cleanup();
  }
});

test("a symlink to a directory outside the workspace is rejected after resolution", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const workspace = join(root, "project");
    const outside = join(root, "outside");
    await mkdir(workspace, { recursive: true });
    await mkdir(outside, { recursive: true });
    await symlink(outside, join(workspace, "escape"));
    const workspaceDirectory = await resolveDirectoryPath(workspace, "workspace directory");
    const requestedDirectory = await resolveDirectoryPath(
      join(workspace, "escape"),
      "agent working directory",
    );

    assert.throws(
      () => resolveWorkspaceScope({ workspaceDirectory, requestedDirectory }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /outside/i);
        return true;
      },
    );
  } finally {
    await cleanup();
  }
});

// Compile-time contract: `pnpm run typecheck` must reject an unchecked SDK directory string.
function assertUncheckedDirectoryStringIsRejected(directory: string): void {
  // @ts-expect-error Raw directory strings must be validated with resolveDirectoryPath.
  void resolveWorkspaceScope({ workspaceDirectory: null, requestedDirectory: directory });
}
