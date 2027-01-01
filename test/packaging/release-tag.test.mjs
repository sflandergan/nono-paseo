import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { releaseTagMatchesVersion } from "../../scripts/check-release-tag.mjs";

// Tests for deciding whether a release tag names the package.json version.

const repositoryRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const fixtureParent = join(tmpdir(), "nono-paseo");

test("tag v0.1.0 is accepted for version 0.1.0", () => {
  assert.equal(releaseTagMatchesVersion("v0.1.0", "0.1.0"), true);
});

test("tag v0.2.0 is refused for version 0.1.0", () => {
  assert.equal(releaseTagMatchesVersion("v0.2.0", "0.1.0"), false);
});

test("tags 0.1.0, v0.1, and v0.1.0-rc1 are refused for version 0.1.0", () => {
  for (const tag of ["0.1.0", "v0.1", "v0.1.0-rc1"]) {
    assert.equal(releaseTagMatchesVersion(tag, "0.1.0"), false, tag);
  }
});

test("a version that is not MAJOR.MINOR.PATCH is refused even with a matching tag", () => {
  assert.equal(releaseTagMatchesVersion("v0.1.0-rc1", "0.1.0-rc1"), false);
  assert.equal(releaseTagMatchesVersion("v0.1", "0.1"), false);
});

test("a mismatched tag is refused when the script is run through a symlinked directory", async () => {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "release-tag-"));
  try {
    const linkedRoot = join(root, "repository");
    await symlink(repositoryRoot, linkedRoot, "dir");
    const result = spawnSync(
      process.execPath,
      [join(linkedRoot, "scripts", "check-release-tag.mjs"), "v0.2.0", "0.1.0"],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /v0\.1\.0/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
