import { parseAbsolutePath, type AbsolutePath } from "../../absolute-path.ts";
import type { AgentId } from "../../agent-id.ts";
import { isJsonObject } from "../../json-object.ts";
import { agentPathKeyFor } from "../agent-path-key.ts";
import { GENERATED_VOLUME_NAME_PREFIX, parseVolumeName, type VolumeName } from "../volume-name.ts";

/**
 * The Docker workspace volume: the per-agent volume that stands for the agent's workspace
 * directory.
 */

/** An agent's Docker workspace volume and the workspace directory it is bound to. */
export interface DockerWorkspaceVolume {
  readonly name: VolumeName;
  readonly workspaceDirectory: AbsolutePath;
}

/** The agent's volume name; its reserved prefix keeps any client from creating it. */
export function dockerWorkspaceVolumeName(agentId: AgentId): VolumeName {
  const name = parseVolumeName(
    `${GENERATED_VOLUME_NAME_PREFIX}${agentPathKeyFor(agentId)}-workspace`,
  );
  if (name === null) {
    throw new Error(`The Docker workspace volume name for agent "${agentId}" is invalid.`);
  }
  return name;
}

/** Restores the volume from the agent's saved file; `null` for anything else. */
export function parseDockerWorkspaceVolume(savedVolume: unknown): DockerWorkspaceVolume | null {
  if (!isJsonObject(savedVolume)) return null;
  const name = parseVolumeName(savedVolume["name"]);
  const workspaceDirectory = parseAbsolutePath(savedVolume["workspaceDirectory"]);
  return name !== null && workspaceDirectory !== null ? { name, workspaceDirectory } : null;
}
