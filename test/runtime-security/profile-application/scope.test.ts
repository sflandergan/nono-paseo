import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveProfileScope } from "../../../src/runtime-security/profile-application/scope.ts";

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

    const scope = await resolveProfileScope(workspace, requested);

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

    const scope = await resolveProfileScope(worktree, worktree);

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

    const scope = await resolveProfileScope(null, requested);

    assert.equal(scope, await realpath(requested));
  } finally {
    await cleanup();
  }
});

test("a child directory whose name starts with two dots is inside its workspace", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const workspace = join(root, "project");
    const requested = join(workspace, "..cache");
    await mkdir(requested, { recursive: true });

    const scope = await resolveProfileScope(workspace, requested);

    assert.equal(scope, await realpath(workspace));
  } finally {
    await cleanup();
  }
});

test("a sibling directory sharing a textual prefix is outside its workspace", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const workspace = join(root, "project");
    const requested = join(root, "project-other");
    await mkdir(workspace, { recursive: true });
    await mkdir(requested, { recursive: true });

    await assert.rejects(resolveProfileScope(workspace, requested), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /outside/i);
      return true;
    });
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

    await assert.rejects(
      resolveProfileScope(workspace, join(workspace, "escape")),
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

test("a workspace directory reached through a symlink is canonicalized", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const realWorkspace = join(root, "real-project");
    const requested = join(realWorkspace, "app");
    const linkedWorkspace = join(root, "linked-project");
    await mkdir(requested, { recursive: true });
    await symlink(realWorkspace, linkedWorkspace);

    const scope = await resolveProfileScope(linkedWorkspace, requested);

    assert.equal(scope, await realpath(realWorkspace));
  } finally {
    await cleanup();
  }
});

test("a missing requested directory prevents profile application", async () => {
  const { root, cleanup } = await createFixture();
  try {
    await assert.rejects(resolveProfileScope(null, join(root, "missing")), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /does not exist/i);
      return true;
    });
  } finally {
    await cleanup();
  }
});

test("a requested file rather than a directory prevents profile application", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const file = join(root, "notes.txt");
    await writeFile(file, "not a directory");

    await assert.rejects(resolveProfileScope(null, file), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /not a directory/i);
      return true;
    });
  } finally {
    await cleanup();
  }
});

test("a relative requested directory prevents profile application", async () => {
  const { root, cleanup } = await createFixture();
  try {
    await assert.rejects(resolveProfileScope(null, "relative/directory"), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /absolute/i);
      return true;
    });
    assert.ok(root);
  } finally {
    await cleanup();
  }
});

test("a missing workspace directory prevents profile application", async () => {
  const { root, cleanup } = await createFixture();
  try {
    const requested = join(root, "agent");
    await mkdir(requested, { recursive: true });

    await assert.rejects(
      resolveProfileScope(join(root, "missing-workspace"), requested),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /does not exist/i);
        return true;
      },
    );
  } finally {
    await cleanup();
  }
});
