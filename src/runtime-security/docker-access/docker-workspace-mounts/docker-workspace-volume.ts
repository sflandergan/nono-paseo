import { type AbsolutePath } from "../../absolute-path.ts";
import type { AgentId } from "../../agent-id.ts";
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
