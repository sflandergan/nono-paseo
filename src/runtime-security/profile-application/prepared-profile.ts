import { resolvePaseoHomeDirectory } from "../paseo-home.ts";
import type { FilePath } from "./file-path.ts";
import { findNonoExecutable } from "./nono-executable.ts";
import type { OpenCodeProfile } from "./opencode-profile.ts";
import {
  type PrepareOpenCodeProfileOptions,
  prepareOpenCodeProfile,
} from "./prepare-opencode-profile.ts";

/**
 * Prepares the nono executable and profile for one opening, checking the official OpenCode pack
 * before any Docker access opens.
 */

/** The nono executable and profile prepared for one opening. */
export interface PreparedProfile {
  readonly nonoExecutable: FilePath;
  readonly profile: OpenCodeProfile;
}

/** What preparing a profile needs besides the Paseo home and the nono executable it resolves. */
export type CheckPackAndPrepareProfileOptions = Omit<
  PrepareOpenCodeProfileOptions,
  "nonoExecutable" | "paseoHome"
>;

/**
 * Resolves the Paseo home, finds the nono executable, and prepares the profile for one opening,
 * checking the official OpenCode pack on every platform before the macOS OpenCode Playwright
 * profile is written. Rejects when nono is unavailable, the Paseo home is unusable, or the
 * official OpenCode pack is missing or unusable, so the opening ends before Docker access is set
 * up.
 */
export async function checkPackAndPrepareProfile(
  options: CheckPackAndPrepareProfileOptions,
): Promise<PreparedProfile> {
  const paseoHome = await resolvePaseoHomeDirectory();
  const nonoExecutable = await findNonoExecutable();
  const profile = await prepareOpenCodeProfile({
    nonoExecutable,
    paseoHome,
    logger: options.logger,
    signal: options.signal,
    deadline: options.deadline,
    platform: options.platform,
  });
  return { nonoExecutable, profile };
}
