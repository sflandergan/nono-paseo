import { type AbsolutePath, joinAbsolutePath } from "../absolute-path.ts";
import { writeFileAtomically } from "../atomic-file.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { type FilePath, resolveFilePath } from "./file-path.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "./opencode-playwright-profile.ts";

/** Maintains the shared OpenCode Playwright profile beneath the trusted Paseo home. */

/** The deterministic shared destination; it is not agent-specific and receives no launch grant. */
export function openCodePlaywrightProfilePath(paseoHome: DirectoryPath): AbsolutePath {
  return joinAbsolutePath(paseoHome, "nono-paseo", "profiles", "opencode-playwright.json");
}

/** Rewrites stale or edited content atomically and validates the resulting canonical file path. */
export async function writeOpenCodePlaywrightProfile(paseoHome: DirectoryPath): Promise<FilePath> {
  const path = openCodePlaywrightProfilePath(paseoHome);
  await writeFileAtomically(path, `${JSON.stringify(OPENCODE_PLAYWRIGHT_PROFILE, null, 2)}\n`);
  return resolveFilePath(path, "OpenCode Playwright profile");
}
