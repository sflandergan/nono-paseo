import { join } from "node:path";
import { describeError } from "../error-description.ts";
import { resolvePaseoHomeDirectory } from "../paseo-home.ts";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";

/**
 * Resolves the canonical OpenCode runtime directory beneath the Paseo home directory.
 */

const OPENCODE_RUNTIME_PATH_SEGMENTS = ["runtime", "opencode"] as const;

/**
 * Resolves the OpenCode runtime directory beneath the Paseo home directory.
 *
 * The home is read only from this trusted plugin process's `PASEO_HOME`; agent launch overrides,
 * workspace data, and metadata are never consulted. The home must be an existing absolute
 * directory, though a symbolic link to one is accepted. The fixed `runtime/opencode` directory
 * beneath the canonical home must already exist and must not redirect elsewhere. This resolver
 * never creates or widens paths. The returned directory is the only added read-only launch grant.
 */
export async function resolveOpenCodeRuntimeDirectory(): Promise<DirectoryPath> {
  const canonicalHome = await resolvePaseoHomeDirectory();
  return resolveRuntimeDirectoryUnderHome(canonicalHome);
}

async function resolveRuntimeDirectoryUnderHome(
  canonicalHome: DirectoryPath,
): Promise<DirectoryPath> {
  const expectedDirectory = join(canonicalHome, ...OPENCODE_RUNTIME_PATH_SEGMENTS);
  let openCodeRuntimeDirectory: DirectoryPath;
  try {
    openCodeRuntimeDirectory = await resolveDirectoryPath(
      expectedDirectory,
      "OpenCode runtime directory",
    );
  } catch (error) {
    throw new Error(
      `${describeError(error)} Repair the OpenCode runtime layout under the Paseo home ` +
        `directory "${canonicalHome}"; Paseo creates it during provider initialization.`,
    );
  }
  if (openCodeRuntimeDirectory !== expectedDirectory) {
    throw new Error(
      `The OpenCode runtime directory "${expectedDirectory}" resolves to ` +
        `"${openCodeRuntimeDirectory}". Remove the redirect of the OpenCode runtime layout, or ` +
        `repair the layout under the Paseo home directory "${canonicalHome}".`,
    );
  }
  return openCodeRuntimeDirectory;
}
