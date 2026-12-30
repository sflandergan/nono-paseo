import assert from "node:assert/strict";
import test from "node:test";
import { releaseTagMatchesVersion } from "../../scripts/check-release-tag.mjs";

// Unit tests for deciding whether a release tag names the package.json version.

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
