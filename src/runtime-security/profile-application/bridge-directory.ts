import { isAbsolute, join } from "node:path";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";

const DAEMON_HOME_VARIABLE = "PASEO_HOME";
const BRIDGE_PATH_SEGMENTS = ["runtime", "opencode"] as const;

/**
 * Resolves the generated OpenCode bridge directory beneath Paseo's daemon home.
 *
 * The home is read only from this trusted plugin process's `PASEO_HOME`; agent launch overrides,
 * workspace data, and metadata are never consulted. The home must be an existing absolute
 * directory, though a symbolic link to one is accepted. The fixed `runtime/opencode` directory
 * beneath the canonical home must already exist and must not redirect elsewhere. Paseo creates
 * that directory during provider initialization; this resolver never creates or widens paths.
 * The returned directory is the only added launch read grant.
 */
export async function resolveOpenCodeBridgeDirectory(): Promise<DirectoryPath> {
  const daemonHome = readDaemonHome();
  const canonicalHome = await resolveDaemonHome(daemonHome);
  return resolveBridgeDirectory(canonicalHome);
}

function readDaemonHome(): string {
  const daemonHome = process.env[DAEMON_HOME_VARIABLE];
  if (daemonHome === undefined || daemonHome.trim() === "") {
    throw new Error(
      `The daemon home environment variable ${DAEMON_HOME_VARIABLE} is not set. ` +
        "Start Paseo with a standard launcher that supplies the actual absolute home, " +
        "or pass that home with --home.",
    );
  }
  if (!isAbsolute(daemonHome)) {
    throw new Error(
      `The daemon home "${daemonHome}" from ${DAEMON_HOME_VARIABLE} is not an absolute path. ` +
        "Start Paseo with a standard launcher and the actual absolute home; " +
        "relative paths and tilde expansion are not supported.",
    );
  }
  return daemonHome;
}

async function resolveDaemonHome(daemonHome: string): Promise<DirectoryPath> {
  try {
    return await resolveDirectoryPath(daemonHome, "daemon home");
  } catch (error) {
    throw new Error(
      `${describeError(error)} Start Paseo with a standard launcher that supplies the actual ` +
        "absolute home, or repair the daemon home.",
    );
  }
}

async function resolveBridgeDirectory(canonicalHome: DirectoryPath): Promise<DirectoryPath> {
  const expectedDirectory = join(canonicalHome, ...BRIDGE_PATH_SEGMENTS);
  let bridgeDirectory: DirectoryPath;
  try {
    bridgeDirectory = await resolveDirectoryPath(
      expectedDirectory,
      "generated OpenCode bridge directory",
    );
  } catch (error) {
    throw new Error(
      `${describeError(error)} Repair the generated runtime layout under the daemon home ` +
        `"${canonicalHome}"; Paseo creates it during provider initialization.`,
    );
  }
  if (bridgeDirectory !== expectedDirectory) {
    throw new Error(
      `The generated OpenCode bridge directory "${expectedDirectory}" resolves to ` +
        `"${bridgeDirectory}". Remove the redirect of the generated runtime layout, or repair ` +
        `the layout under the daemon home "${canonicalHome}".`,
    );
  }
  return bridgeDirectory;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
