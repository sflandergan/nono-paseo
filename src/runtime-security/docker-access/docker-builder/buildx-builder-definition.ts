import { execFile } from "node:child_process";
import { mkdir, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import type { AgentId } from "../../agent-id.ts";
import { describeError } from "../../error-description.ts";
import {
  DOCKER_CLI_TIMEOUT_MS,
  HOST_COMMAND_OUTPUT_LIMIT_BYTES,
  hostCommandTimeoutMs,
} from "../../host-command-limits.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../profile-application/directory-path.ts";
import { agentPathKeyFor } from "../agent-path-key.ts";
import type { DockerAccessLogger } from "../docker-access-logger.ts";
import type { DockerDaemonSocket } from "../docker-daemon-socket.ts";
import { unixSocketPath, type UnixSocketPath } from "../unix-socket-path.ts";
import { BUILDX_BUILDER_NAME } from "./buildx-builder-name.ts";
import { dockerBuilderNameFor } from "./docker-builder-name.ts";

/**
 * The per-agent buildx builder definition: writing it for a launch within the Paseo hook budget
 * and the plumbing that makes the agent's buildx reach its Docker builder through an exec into the
 * Docker builder's container.
 */

declare const buildxDirectoryPathBrand: unique symbol;

/**
 * An agent's buildx directory location under the Paseo home.
 *
 * The directory may not exist yet: writing the buildx builder definition creates it and removal
 * deletes it. Only `buildxDirectoryFor` creates this value.
 */
export type BuildxDirectoryPath = string & {
  readonly [buildxDirectoryPathBrand]: "BuildxDirectoryPath";
};

/** A buildx builder definition written for one launch. */
export interface BuildxBuilderDefinition {
  /** The agent's buildx directory, which the launch grants read-write and names as `BUILDX_CONFIG`. */
  readonly directory: DirectoryPath;
  /** The builder the launch selects with `BUILDX_BUILDER`. */
  readonly builderName: typeof BUILDX_BUILDER_NAME;
}

/** What writing an agent's buildx builder definition needs. */
export interface BuildxBuilderDefinitionRequest {
  readonly paseoHome: DirectoryPath;
  readonly agentId: AgentId;
  /** The real Docker daemon socket; `docker buildx create` reads it from `DOCKER_HOST`. */
  readonly daemonSocket: UnixSocketPath;
  /** The environment `docker` runs in; `PATH` locates it. */
  readonly env: NodeJS.ProcessEnv;
  /** The opening's abort signal; aborting stops `docker buildx create`. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

/** What setting up an agent's buildx builder definition needs from the plugin process. */
export interface BuildxBuilderDefinitionDependencies {
  /** Receives warnings about Docker access; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /** The environment `docker` runs in; `PATH` locates it. */
  readonly env: NodeJS.ProcessEnv;
  /** The host's Docker daemon socket check. */
  readonly daemonSocket: DockerDaemonSocket;
  /** Resolves the canonical Paseo home directory. */
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  /** Starts pulling the Docker builder image once the definition is written. */
  readonly pullImageInBackground: () => void;
  /** The opening's abort signal; aborting stops `docker buildx create`. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

const DIRECTORY_MODE = 0o700;

/**
 * Sets up the agent's buildx builder definition against the real Docker daemon socket and, when
 * that works, starts pulling the Docker builder image. A failure is reported and returns `null`;
 * it never rejects, so a failed Docker access setup never refuses a launch.
 */
export async function setupBuildxBuilderDefinition(
  agentId: AgentId,
  deps: BuildxBuilderDefinitionDependencies,
): Promise<BuildxBuilderDefinition | null> {
  try {
    const availableSocket = await deps.daemonSocket.available();
    if (availableSocket === null) return null;
    const daemonSocket = unixSocketPath(await realpath(availableSocket), "Docker daemon socket");
    const definition = await createBuildxBuilderDefinition({
      paseoHome: await deps.resolvePaseoHome(),
      agentId,
      daemonSocket,
      env: deps.env,
      signal: deps.signal,
      deadline: deps.deadline,
    });
    deps.pullImageInBackground();
    return definition;
  } catch (error) {
    deps.logger.warn(
      `nono-paseo: the buildx builder definition for agent "${agentId}" could not be written (${describeError(error)}); opening with the legacy builder only`,
    );
    return null;
  }
}

/** The agent's buildx directory under the Paseo home, beside the file of its Docker objects. */
export function buildxDirectoryFor(
  paseoHome: DirectoryPath,
  agentId: AgentId,
): BuildxDirectoryPath {
  return join(
    paseoHome,
    "nono-paseo",
    "docker",
    "agents",
    agentPathKeyFor(agentId),
    "buildx",
  ) as BuildxDirectoryPath;
}

/**
 * Creates the agent's buildx builder definition on the host. The directory is deleted first, which
 * also discards anything the sandboxed agent wrote there, and `docker buildx create` then
 * registers the `remote` driver for the agent's Docker builder; it only needs the container's
 * name, so the container may not exist yet. Rejects with docker's own message when that fails,
 * when the opening is aborted, or when the deadline passes before it finishes.
 */
export async function createBuildxBuilderDefinition(
  request: BuildxBuilderDefinitionRequest,
): Promise<BuildxBuilderDefinition> {
  const directory = buildxDirectoryFor(request.paseoHome, request.agentId);
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
  await runBuildxCreate(
    [
      "buildx",
      "create",
      "--name",
      BUILDX_BUILDER_NAME,
      "--driver",
      "remote",
      "--driver-opt",
      "default-load=true",
      `docker-container://${dockerBuilderNameFor(request.agentId)}`,
    ],
    { ...request.env, BUILDX_CONFIG: directory, DOCKER_HOST: `unix://${request.daemonSocket}` },
    request.signal,
    request.deadline,
  );
  return {
    directory: await resolveDirectoryPath(directory, "buildx directory"),
    builderName: BUILDX_BUILDER_NAME,
  };
}

/** Deletes the agent's buildx directory; one that is already gone is not an error. */
export async function removeBuildxDirectory(
  paseoHome: DirectoryPath,
  agentId: AgentId,
): Promise<void> {
  await rm(buildxDirectoryFor(paseoHome, agentId), { recursive: true, force: true });
}

function runBuildxCreate(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      "docker",
      [...args],
      {
        env,
        encoding: "utf8",
        timeout: hostCommandTimeoutMs(DOCKER_CLI_TIMEOUT_MS, deadline),
        maxBuffer: HOST_COMMAND_OUTPUT_LIMIT_BYTES,
        signal,
      },
      (error, _stdout, stderr) => {
        if (error === null) {
          resolve();
          return;
        }
        reject(new Error(stderr.trim() === "" ? error.message : stderr.trim()));
      },
    );
  });
}
