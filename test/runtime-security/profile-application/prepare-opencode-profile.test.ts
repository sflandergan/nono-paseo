import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "../../../src/runtime-security/profile-application/opencode-playwright-profile.ts";
import { openCodePlaywrightProfilePath } from "../../../src/runtime-security/profile-application/opencode-playwright-profile-file.ts";
import { prepareOpenCodeProfile } from "../../../src/runtime-security/profile-application/prepare-opencode-profile.ts";

/** The profile an opening uses on each platform, and the shared file written for macOS. */

interface ProfileFixture {
  readonly paseoHome: DirectoryPath;
  readonly warnings: string[];
}

async function createFixture(t: TestContext): Promise<ProfileFixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "opencode-profile-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    paseoHome: await resolveDirectoryPath(root, "Paseo home directory"),
    warnings: [],
  };
}

function loggerFor(fixture: ProfileFixture) {
  return { warn: (message: string) => fixture.warnings.push(message) };
}

test("an opening on macOS uses a file that holds the OpenCode Playwright profile", async (t) => {
  const fixture = await createFixture(t);

  const profile = await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");

  assert.equal(profile, openCodePlaywrightProfilePath(fixture.paseoHome));
  assert.deepEqual(JSON.parse(await readFile(profile, "utf8")), OPENCODE_PLAYWRIGHT_PROFILE);
  assert.deepEqual(fixture.warnings, []);
});

test("an edited OpenCode Playwright profile is restored by the next opening on macOS", async (t) => {
  const fixture = await createFixture(t);
  const file = openCodePlaywrightProfilePath(fixture.paseoHome);
  await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");
  await writeFile(file, '{"edited":true}', "utf8");

  await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");

  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), OPENCODE_PLAYWRIGHT_PROFILE);
});

test("an opening on Linux uses the official OpenCode profile and writes no profile file", async (t) => {
  const fixture = await createFixture(t);

  const profile = await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "linux");

  assert.equal(profile, OPENCODE_PACK);
  await assert.rejects(stat(openCodePlaywrightProfilePath(fixture.paseoHome)), { code: "ENOENT" });
});

test("an opening on macOS that cannot write the profile file warns once with the path and cause and uses the official OpenCode profile", async (t) => {
  const fixture = await createFixture(t);
  await writeFile(join(fixture.paseoHome, "nono-paseo"), "a file blocks the directory", "utf8");

  const profile = await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");

  assert.equal(profile, OPENCODE_PACK);
  assert.equal(fixture.warnings.length, 1);
  assert.ok(fixture.warnings[0]?.includes(openCodePlaywrightProfilePath(fixture.paseoHome)));
  assert.match(fixture.warnings[0] ?? "", /ENOTDIR|EEXIST/);
});
