import { describeError } from "../error-description.ts";
import type { PluginLogger } from "../plugin-logger.ts";
import type { DirectoryPath } from "./directory-path.ts";
import type { FilePath } from "./file-path.ts";
import { ensureOpenCodePack, type EnsureOpenCodePackOptions } from "./opencode-pack.ts";
import { OPENCODE_PACK, type OpenCodeProfile } from "./opencode-profile.ts";
import {
  openCodePlaywrightProfilePath,
  writeOpenCodePlaywrightProfile,
} from "./opencode-playwright-profile-file.ts";

/** Prepares the profile an opening's launch applies on the current platform. */

export interface PrepareOpenCodeProfileOptions extends EnsureOpenCodePackOptions {
  readonly nonoExecutable: FilePath;
  readonly paseoHome: DirectoryPath;
  readonly logger: PluginLogger;
  /** Overrides the host platform in tests. */
  readonly platform?: NodeJS.Platform;
}

/**
 * Ensures the official pack on every platform, because the OpenCode Playwright profile extends it;
 * a pack that cannot be made usable refuses the opening. On macOS, then rewrites the OpenCode
 * Playwright profile's file, because nono reads the profile from disk, and returns its path. If
 * only that write fails, warns once with the path and cause and returns the official pack, so the
 * launch stays sandboxed. Other platforms use the official pack and write nothing.
 */
export async function prepareOpenCodeProfile(
  options: PrepareOpenCodeProfileOptions,
): Promise<OpenCodeProfile> {
  const { nonoExecutable, paseoHome, logger, signal, deadline } = options;
  await ensureOpenCodePack(nonoExecutable, { signal, deadline });
  if ((options.platform ?? process.platform) !== "darwin") return OPENCODE_PACK;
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
