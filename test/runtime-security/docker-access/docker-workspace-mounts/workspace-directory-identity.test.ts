import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  isUnchanged,
  parseWorkspaceDirectoryIdentity,
  readWorkspaceDirectoryIdentity,
} from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";

/** The Workspace directory identity: unchanged, replaced, and missing workspace directories. */

async function createWorkspace(t: TestContext) {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "identity-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "workspace"));
  const workspace = await resolveDirectoryPath(join(root, "workspace"), "workspace directory");
  const identity = await readWorkspaceDirectoryIdentity(workspace);
  assert.ok(identity !== null);
  return { root, workspace, identity };
}

test("a workspace directory that was not moved or replaced is recognised as unchanged", async (t) => {
  const { identity } = await createWorkspace(t);
  assert.equal(await isUnchanged(identity), true);
});

test("a workspace directory replaced by a symlink to another directory is not recognised", async (t) => {
  const { root, workspace, identity } = await createWorkspace(t);
  await rename(workspace, join(root, "moved"));
  await mkdir(join(root, "other"));
  await symlink(join(root, "other"), workspace);
  assert.equal(await isUnchanged(identity), false);
});

test("a workspace directory replaced by a new directory at the same path is not recognised", async (t) => {
  const { root, workspace, identity } = await createWorkspace(t);
  await rename(workspace, join(root, "moved"));
  await mkdir(workspace);
  assert.equal(await isUnchanged(identity), false);
});

test("a workspace directory that no longer exists is not recognised", async (t) => {
  const { root, workspace, identity } = await createWorkspace(t);
  await rename(workspace, join(root, "moved"));
  assert.equal(await isUnchanged(identity), false);
});

test("a saved identity with a relative path is ignored", () => {
  assert.equal(
    parseWorkspaceDirectoryIdentity({ realPath: "workspace", device: "1", inode: "2" }),
    null,
  );
});
