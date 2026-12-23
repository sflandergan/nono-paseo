import { describeError } from "../error-description.ts";
import type { PluginLogger } from "../plugin-logger.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { OPENCODE_PACK, type OpenCodeProfile } from "./opencode-profile.ts";
import {
  openCodePlaywrightProfilePath,
  writeOpenCodePlaywrightProfile,
} from "./opencode-playwright-profile-file.ts";

/** Prepares the profile an opening's launch applies on the current platform. */

/**
 * On macOS, rewrites the OpenCode Playwright profile's file, because nono reads the profile from
 * disk, and returns its path. If that fails, warns once with the path and cause and returns the
 * official pack, so the launch stays sandboxed. Other platforms use the official pack and write
 * nothing.
 */
export async function prepareOpenCodeProfile(
  paseoHome: DirectoryPath,
  logger: PluginLogger,
  platform: NodeJS.Platform = process.platform,
): Promise<OpenCodeProfile> {
  if (platform !== "darwin") return OPENCODE_PACK;
  const path = openCodePlaywrightProfilePath(paseoHome);
  try {
    return await writeOpenCodePlaywrightProfile(paseoHome);
  } catch (error) {
    logger.warn(
      `nono-paseo: could not write or resolve the OpenCode Playwright profile "${path}": ${describeError(error)}; using the official OpenCode profile "${OPENCODE_PACK}" instead`,
    );
    return OPENCODE_PACK;
  }
}
