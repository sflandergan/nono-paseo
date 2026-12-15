import { isAbsolute } from "node:path";
import { describeError } from "./error-description.ts";
import { type DirectoryPath, resolveDirectoryPath } from "./profile-application/directory-path.ts";

/**
 * Resolves the canonical Paseo home directory from the trusted plugin environment.
 */

const PASEO_HOME_VARIABLE = "PASEO_HOME";

/**
 * Resolves the canonical Paseo home directory from the trusted plugin environment.
 *
 * Reads `PASEO_HOME` only from this process's environment (never from agent-supplied values),
 * requires a nonempty absolute path, and canonicalizes the existing directory. Docker access
 * builds its daemon proxy socket and the directory that keeps the agent Docker objects under
 * this home.
 */
export async function resolvePaseoHomeDirectory(): Promise<DirectoryPath> {
  const paseoHome = readPaseoHome();
  return resolvePaseoHome(paseoHome);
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
