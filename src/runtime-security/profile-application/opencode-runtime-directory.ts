import { isAbsolute, join } from "node:path";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";

const PASEO_HOME_VARIABLE = "PASEO_HOME";
const OPENCODE_RUNTIME_PATH_SEGMENTS = ["runtime", "opencode"] as const;

/**
 * Resolves the canonical Paseo home directory from the trusted plugin environment.
 *
 * Reads `PASEO_HOME` only from this process's environment (never from agent-supplied values),
 * requires a nonempty absolute path, and canonicalizes the existing directory. Docker access
 * builds its proxy socket and agent Docker resource directories under this home.
 */
export async function resolvePaseoHomeDirectory(): Promise<DirectoryPath> {
  const paseoHome = readPaseoHome();
  return resolvePaseoHome(paseoHome);
}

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

function readPaseoHome(): string {
  const paseoHome = process.env[PASEO_HOME_VARIABLE];
  if (paseoHome === undefined || paseoHome.trim() === "") {
    throw new Error(
      `The Paseo home directory is not set in the environment variable ${PASEO_HOME_VARIABLE}. ` +
        "Start Paseo with a standard launcher that supplies the actual absolute home, " +
        "or pass that home with --home.",
    );
  }
  if (!isAbsolute(paseoHome)) {
    throw new Error(
      `The Paseo home directory "${paseoHome}" from ${PASEO_HOME_VARIABLE} is not an ` +
        "absolute path. Start Paseo with a standard launcher and the actual absolute home; " +
        "relative paths and tilde expansion are not supported.",
    );
  }
  return paseoHome;
}

async function resolvePaseoHome(paseoHome: string): Promise<DirectoryPath> {
  try {
    return await resolveDirectoryPath(paseoHome, "Paseo home directory");
  } catch (error) {
    throw new Error(
      `${describeError(error)} Start Paseo with a standard launcher that supplies the actual ` +
        "absolute home, or repair the Paseo home directory.",
    );
  }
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

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
