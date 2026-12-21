import { execFile } from "node:child_process";
import { isAbsolute } from "node:path";
import { isJsonObject } from "./strict-json.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * The host Docker CLI's Docker CLI plugins: listing them through `docker info`, selecting the
 * compose and buildx plugins, and validating their paths.
 */

declare const dockerCliPluginPathBrand: unique symbol;

/**
 * A Docker CLI plugin binary path as the host Docker CLI reported it.
 *
 * Only `dockerCliPluginPath` creates this value, from a host plugin listing or a resolved real
 * path.
 */
export type DockerCliPluginPath = string & {
  readonly [dockerCliPluginPathBrand]: "DockerCliPluginPath";
};

/** The Docker CLI plugins a launch exposes inside the sandbox, by the name the Docker CLI calls them. */
export const DOCKER_CLI_PLUGIN_NAMES = ["compose", "buildx"] as const;

/** One of the Docker CLI plugins a launch exposes inside the sandbox. */
export type DockerCliPluginName = (typeof DOCKER_CLI_PLUGIN_NAMES)[number];

/** A selected host Docker CLI plugin: its Docker CLI name and its reported path. */
export interface DockerCliPlugin {
  readonly name: DockerCliPluginName;
  /** The path the host Docker CLI reported; preparation resolves it to its real path before linking. */
  readonly path: DockerCliPluginPath;
}

/** What listing the host's Docker CLI plugins needs. */
interface DockerCliPluginDiscoveryRequest {
  /** The environment `docker` runs in; `PATH` locates it and it is otherwise the host's own. */
  readonly env: NodeJS.ProcessEnv;
  /** The real Docker daemon socket; `docker info` reads it from `DOCKER_HOST`. */
  readonly daemonSocket: UnixSocketPath;
  /** The opening's abort signal; aborting stops `docker info`. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

const DOCKER_INFO_TIMEOUT_MS = 15_000;
const OUTPUT_LIMIT_BYTES = 1024 * 1024;

/** Validates an absolute Docker CLI plugin path from a host plugin listing or a resolved real path. */
export function dockerCliPluginPath(value: string): DockerCliPluginPath {
  if (!isAbsolute(value)) {
    throw new Error(`The Docker CLI plugin path "${value}" is not an absolute path.`);
  }
  return value as DockerCliPluginPath;
}

/**
 * Lists the host Docker CLI's Docker CLI plugins by running the host's `docker` with the
 * daemon's environment as-is and only `DOCKER_HOST` pinned to the real daemon socket, as
 * `docker buildx create` already does. No per-agent `DOCKER_CONFIG` is ever added, so a
 * tampered plugin link in a Docker client configuration directory never executes here.
 *
 * Selects exactly the compose and buildx plugins in `DOCKER_CLI_PLUGIN_NAMES` order; entries for
 * other plugins, entries reported with an error, entries without an absolute path, and later
 * duplicates of a name are ignored, and an empty listing selects nothing. Rejects with docker's
 * own message when the listing fails, when the listing is not a JSON array, when the opening is
 * aborted, or when the deadline passes before it finishes.
 */
export async function discoverDockerCliPlugins(
  request: DockerCliPluginDiscoveryRequest,
): Promise<readonly DockerCliPlugin[]> {
  return parseDockerCliPluginListing(await runDockerInfo(request));
}

function parseDockerCliPluginListing(listing: string): readonly DockerCliPlugin[] {
  const trimmed = listing.trim();
  if (trimmed === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("the Docker CLI plugin listing is not JSON");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("the Docker CLI plugin listing is not a JSON array");
  }
  const selected = new Map<DockerCliPluginName, DockerCliPlugin>();
  for (const entry of parsed) {
    const dockerCliPlugin = selectedDockerCliPluginFrom(entry);
    if (dockerCliPlugin !== null && !selected.has(dockerCliPlugin.name)) {
      selected.set(dockerCliPlugin.name, dockerCliPlugin);
    }
  }
  return DOCKER_CLI_PLUGIN_NAMES.flatMap((name) => {
    const dockerCliPlugin = selected.get(name);
    return dockerCliPlugin === undefined ? [] : [dockerCliPlugin];
  });
}

/** The selected Docker CLI plugin one listing entry names, or `null` when the entry is not usable. */
function selectedDockerCliPluginFrom(entry: unknown): DockerCliPlugin | null {
  if (!isJsonObject(entry)) return null;
  const name = entry["Name"];
  if (name !== "compose" && name !== "buildx") return null;
  const reportedError = entry["Err"];
  if (typeof reportedError === "string" && reportedError !== "") return null;
  const path = entry["Path"];
  if (typeof path !== "string" || path === "") return null;
  try {
    return { name, path: dockerCliPluginPath(path) };
  } catch {
    return null;
  }
}

function runDockerInfo(request: DockerCliPluginDiscoveryRequest): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "docker",
      ["info", "--format", "{{json .ClientInfo.Plugins}}"],
      {
        env: { ...request.env, DOCKER_HOST: `unix://${request.daemonSocket}` },
        encoding: "utf8",
        timeout: Math.max(1, Math.min(DOCKER_INFO_TIMEOUT_MS, request.deadline - Date.now())),
        maxBuffer: OUTPUT_LIMIT_BYTES,
        signal: request.signal,
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        reject(new Error(stderr.trim() === "" ? error.message : stderr.trim()));
      },
    );
  });
}
