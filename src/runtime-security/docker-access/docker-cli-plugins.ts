import { execFile } from "node:child_process";
import { describeError } from "../error-description.ts";
import {
  DOCKER_CLI_TIMEOUT_MS,
  HOST_COMMAND_OUTPUT_LIMIT_BYTES,
  hostCommandTimeoutMs,
} from "../host-command-limits.ts";
import { isJsonObject } from "../json-object.ts";
import { type FilePath, resolveFilePath } from "../profile-application/file-path.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * The host Docker CLI's Docker CLI plugins: listing them through `docker info` and reporting for
 * each one its resolved file or why it is unusable.
 */

/** The Docker CLI plugins a launch exposes inside the sandbox, by the name the Docker CLI calls them. */
export const DOCKER_CLI_PLUGIN_NAMES = ["compose", "buildx"] as const;

/** One of the Docker CLI plugins a launch exposes inside the sandbox. */
export type DockerCliPluginName = (typeof DOCKER_CLI_PLUGIN_NAMES)[number];

/** What discovery found for one Docker CLI plugin. */
export type DockerCliPluginDiscovery =
  | { readonly name: DockerCliPluginName; readonly file: FilePath }
  | { readonly name: DockerCliPluginName; readonly unusableBecause: string };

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

/** One host Docker CLI plugin listing entry: its name, reported path, and reported error. */
interface ReportedDockerCliPlugin {
  readonly name: string;
  /** The path the host Docker CLI reported, or `null` when it reported no string path. */
  readonly path: string | null;
  /** The error the host Docker CLI reported, or `null` when it reported no string error. */
  readonly error: string | null;
}

/**
 * Lists the host Docker CLI's Docker CLI plugins by running the host's `docker` with the
 * daemon's environment as-is and only `DOCKER_HOST` pinned to the real daemon socket, as
 * `docker buildx create` already does. No per-agent `DOCKER_CONFIG` is ever added, so a
 * tampered plugin link in a Docker client configuration directory never executes here.
 *
 * Reports exactly one entry per name in `DOCKER_CLI_PLUGIN_NAMES` order: either the plugin's
 * resolved file or why it is unusable. Only the first listing entry for a name is used; entries
 * for other plugins and non-object entries are ignored, and an empty listing marks every name
 * unusable. Rejects with docker's own message when the listing fails, when the opening is
 * aborted, or when the deadline passes before it finishes, and rejects when the listing is not
 * JSON or not a JSON array.
 */
export async function discoverDockerCliPlugins(
  request: DockerCliPluginDiscoveryRequest,
): Promise<readonly DockerCliPluginDiscovery[]> {
  const reported = parseDockerCliPluginListing(await runDockerInfo(request));
  return Promise.all(
    DOCKER_CLI_PLUGIN_NAMES.map((name) =>
      discoveryFor(name, reportedDockerCliPluginNamed(reported, name)),
    ),
  );
}

function parseDockerCliPluginListing(listing: string): readonly ReportedDockerCliPlugin[] {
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
  const reported: ReportedDockerCliPlugin[] = [];
  for (const entry of parsed) {
    if (!isJsonObject(entry)) continue;
    const name = entry["Name"];
    if (typeof name !== "string") continue;
    const path = entry["Path"];
    const error = entry["Err"];
    reported.push({
      name,
      path: typeof path === "string" ? path : null,
      error: typeof error === "string" ? error : null,
    });
  }
  return reported;
}

/** The first reported entry whose name is `name`, or `null` when the listing has none. */
function reportedDockerCliPluginNamed(
  reported: readonly ReportedDockerCliPlugin[],
  name: DockerCliPluginName,
): ReportedDockerCliPlugin | null {
  return reported.find((entry) => entry.name === name) ?? null;
}

/** Reports one named Docker CLI plugin as either its resolved file or why it is unusable. */
async function discoveryFor(
  name: DockerCliPluginName,
  reported: ReportedDockerCliPlugin | null,
): Promise<DockerCliPluginDiscovery> {
  if (reported === null) {
    return { name, unusableBecause: "the host Docker CLI did not report it" };
  }
  if (reported.error !== null && reported.error !== "") {
    return {
      name,
      unusableBecause: `the host Docker CLI reported it with an error: ${reported.error}`,
    };
  }
  if (reported.path === null) {
    return { name, unusableBecause: "the host Docker CLI reported it without a path" };
  }
  try {
    return { name, file: await resolveFilePath(reported.path, "Docker CLI plugin") };
  } catch (error) {
    return { name, unusableBecause: describeError(error) };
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
        timeout: hostCommandTimeoutMs(DOCKER_CLI_TIMEOUT_MS, request.deadline),
        maxBuffer: HOST_COMMAND_OUTPUT_LIMIT_BYTES,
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
