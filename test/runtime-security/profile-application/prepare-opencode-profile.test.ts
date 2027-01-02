import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import {
  resolveFilePath,
  type FilePath,
} from "../../../src/runtime-security/profile-application/file-path.ts";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "../../../src/runtime-security/profile-application/opencode-playwright-profile.ts";
import { openCodePlaywrightProfilePath } from "../../../src/runtime-security/profile-application/opencode-playwright-profile-file.ts";
import { prepareOpenCodeProfile } from "../../../src/runtime-security/profile-application/prepare-opencode-profile.ts";

/** The profile an opening uses on each platform, and the shared file written for macOS. */

const USABLE_PACK = JSON.stringify({
  name: "opencode",
  filesystem: {},
  network: {},
  workdir: {},
});

const MISSING_PACK_MESSAGE =
  `The official OpenCode pack "nolabs-ai/opencode" is not installed. Run ` +
  `"nono pull nolabs-ai/opencode" on the Paseo daemon's host as the user that runs the daemon, ` +
  `then open the agent again. The pull can run pack hooks and change your OpenCode configuration.`;

/** Reports the official OpenCode pack as installed while `pack-installed` exists. */
const FAKE_NONO = `#!/bin/sh
PATH=/usr/bin:/bin
directory=$(dirname "$0")
printf '%s\\n' "$*" >> "$directory/commands"
if [ -f "$directory/pack-installed" ]; then printf '%s' '${USABLE_PACK}'; exit 0; fi
echo 'nono: Profile not found: nolabs-ai/opencode' >&2
exit 1
`;

interface ProfileFixture {
  readonly paseoHome: DirectoryPath;
  readonly nonoExecutable: FilePath;
  readonly warnings: string[];
}

async function createFixture(
  t: TestContext,
  { packInstalled = true }: { readonly packInstalled?: boolean } = {},
): Promise<ProfileFixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "opencode-profile-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const nono = join(root, "nono");
  await writeFile(nono, FAKE_NONO, { mode: 0o755 });
  if (packInstalled) await writeFile(join(root, "pack-installed"), "");
  return {
    paseoHome: await resolveDirectoryPath(root, "Paseo home directory"),
    nonoExecutable: await resolveFilePath(nono, "nono executable"),
    warnings: [],
  };
}

function prepareOn(platform: NodeJS.Platform, fixture: ProfileFixture) {
  return prepareOpenCodeProfile({
    nonoExecutable: fixture.nonoExecutable,
    paseoHome: fixture.paseoHome,
    logger: { warn: (message) => fixture.warnings.push(message) },
    deadline: hookDeadlineFrom(),
    platform,
  });
}

test("an opening on macOS uses a file that holds the OpenCode Playwright profile", async (t) => {
  const fixture = await createFixture(t);

  const profile = await prepareOn("darwin", fixture);

  assert.equal(profile, openCodePlaywrightProfilePath(fixture.paseoHome));
  assert.deepEqual(JSON.parse(await readFile(profile, "utf8")), OPENCODE_PLAYWRIGHT_PROFILE);
  assert.deepEqual(fixture.warnings, []);
});

test("an edited OpenCode Playwright profile is restored by the next opening on macOS", async (t) => {
  const fixture = await createFixture(t);
  const file = openCodePlaywrightProfilePath(fixture.paseoHome);
  await prepareOn("darwin", fixture);
  await writeFile(file, '{"edited":true}', "utf8");

  await prepareOn("darwin", fixture);

  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), OPENCODE_PLAYWRIGHT_PROFILE);
});

test("an opening on Linux uses the official OpenCode profile and writes no profile file", async (t) => {
  const fixture = await createFixture(t);

  const profile = await prepareOn("linux", fixture);

  assert.equal(profile, OPENCODE_PACK);
  await assert.rejects(stat(openCodePlaywrightProfilePath(fixture.paseoHome)), { code: "ENOENT" });
});

test("an opening on macOS that cannot write the profile file warns once and uses the official OpenCode profile", async (t) => {
  const fixture = await createFixture(t);
  await writeFile(join(fixture.paseoHome, "nono-paseo"), "a file blocks the directory", "utf8");

  const profile = await prepareOn("darwin", fixture);

  assert.equal(profile, OPENCODE_PACK);
  assert.equal(fixture.warnings.length, 1);
  assert.ok(fixture.warnings[0]?.includes(openCodePlaywrightProfilePath(fixture.paseoHome)));
  assert.match(fixture.warnings[0] ?? "", /ENOTDIR|EEXIST/);
});

test("an opening on macOS checks that the official OpenCode pack is installed", async (t) => {
  const fixture = await createFixture(t);

  await prepareOn("darwin", fixture);

  assert.equal(
    await readFile(join(fixture.paseoHome, "commands"), "utf8"),
    "profile show nolabs-ai/opencode --json\n",
  );
});

test("an opening on macOS with a missing official OpenCode pack is refused with the manual pull command", async (t) => {
  const fixture = await createFixture(t, { packInstalled: false });

  await assert.rejects(prepareOn("darwin", fixture), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, MISSING_PACK_MESSAGE);
    return true;
  });

  assert.deepEqual(fixture.warnings, []);
  await assert.rejects(stat(openCodePlaywrightProfilePath(fixture.paseoHome)), { code: "ENOENT" });
});
