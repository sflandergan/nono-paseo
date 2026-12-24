import assert from "node:assert/strict";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "../../../src/runtime-security/profile-application/opencode-playwright-profile.ts";
import {
  execInContainer,
  removeContainerPathQuietly,
  writeContainerFile,
} from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";

const PROFILE_FILE = "/tmp/opencode-playwright-profile.json";

/**
 * Confirms that nono can load the macOS-only OpenCode Playwright profile from a file. Linux does
 * not enforce its Seatbelt rule, so this does not show that a browser starts on macOS.
 */
export async function scenarioOpenCodePlaywrightProfile(environment: Environment): Promise<void> {
  const { container } = environment;
  try {
    await writeContainerFile(container, PROFILE_FILE, JSON.stringify(OPENCODE_PLAYWRIGHT_PROFILE));
    const shown = await execInContainer(container, [
      "nono",
      "profile",
      "show",
      PROFILE_FILE,
      "--format",
      "manifest",
    ]);
    assert.equal(
      shown.exitCode,
      0,
      `nono cannot load the OpenCode Playwright profile: ${shown.stderr}`,
    );
  } finally {
    await removeContainerPathQuietly(container, PROFILE_FILE);
  }
}
