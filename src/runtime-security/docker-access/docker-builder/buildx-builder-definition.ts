import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { AgentId } from "../../agent-id.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../profile-application/directory-path.ts";
import { agentPathKeyFor } from "../agent-path-key.ts";
import type { UnixSocketPath } from "../unix-socket-path.ts";
import { BUILDX_BUILDER_NAME } from "./buildx-builder-name.ts";
import { dockerBuilderNameFor } from "./docker-builder-name.ts";

/**
 * The per-agent buildx builder definition: plumbing that makes the agent's buildx reach its Docker
 * builder through an exec into the Docker builder's container.
 */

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
}

const DIRECTORY_MODE = 0o700;
const BUILDX_CREATE_TIMEOUT_MS = 15_000;
const OUTPUT_LIMIT_BYTES = 1024 * 1024;

/** The agent's buildx directory under the Paseo home, beside the file of its Docker objects. */
export function buildxDirectoryFor(paseoHome: DirectoryPath, agentId: AgentId): string {
  return join(paseoHome, "nono-paseo", "docker", "agents", agentPathKeyFor(agentId), "buildx");
}

/**
 * Writes the agent's buildx builder definition on the host. The directory is deleted first, which
 * also discards anything the sandboxed agent wrote there, and `docker buildx create` then
 * registers the `remote` driver for the agent's Docker builder; it only needs the container's
 * name, so the container may not exist yet. Rejects with docker's own message when that fails.
 */
export async function writeBuildxBuilderDefinition(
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

function runBuildxCreate(args: readonly string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      "docker",
      [...args],
      { env, encoding: "utf8", timeout: BUILDX_CREATE_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT_BYTES },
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
