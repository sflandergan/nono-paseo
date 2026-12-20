import { join } from "node:path";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";

/**
 * Resolves the host's GitHub CLI configuration directory from the plugin's trusted environment.
 */

/**
 * Resolves the GitHub CLI configuration directory, or `null` when none is usable.
 *
 * The directory is selected exactly as `gh` selects it, from this process's environment only:
 * `GH_CONFIG_DIR` when nonempty, then `$XDG_CONFIG_HOME/gh` when `XDG_CONFIG_HOME` is nonempty,
 * then `$HOME/.config/gh`. Only unset or empty values fall through to the next step: a relative,
 * missing, or non-directory selected candidate yields `null` rather than a lower-priority
 * directory. The selected candidate is canonicalized, so a symlinked directory resolves to its
 * real target. Any lookup failure yields `null`: no grant follows from it and the opening is
 * never refused. No file inside the directory is read.
 */
export async function resolveGitHubCliConfigurationDirectory(): Promise<DirectoryPath | null> {
  const candidate = gitHubCliConfigurationDirectoryCandidate();
  if (candidate === null) {
    return null;
  }
  try {
    return await resolveDirectoryPath(candidate, "GitHub CLI configuration directory");
  } catch {
    return null;
  }
}

function gitHubCliConfigurationDirectoryCandidate(): string | null {
  const ghConfigDir = process.env["GH_CONFIG_DIR"];
  if (ghConfigDir !== undefined && ghConfigDir !== "") {
    return ghConfigDir;
  }
  const xdgConfigHome = process.env["XDG_CONFIG_HOME"];
  if (xdgConfigHome !== undefined && xdgConfigHome !== "") {
    return join(xdgConfigHome, "gh");
  }
  const home = process.env["HOME"];
  if (home !== undefined && home !== "") {
    return join(home, ".config", "gh");
  }
  return null;
}
