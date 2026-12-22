import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import { isUnchanged } from "./workspace-directory-identity.ts";

/** Whether an agent's workspace directory may still be opened through Docker. */

/**
 * True when the directory of the recorded identity is unchanged and the Docker workspace volume,
 * if there is one, is bound to that same path.
 */
export async function canOpenWorkspace(objects: AgentDockerObjects): Promise<boolean> {
  const identity = objects.workspaceDirectoryIdentity();
  if (identity === null) return false;
  const volume = objects.dockerWorkspaceVolume();
  if (volume !== null && volume.workspaceDirectory !== identity.realPath) return false;
  return isUnchanged(identity);
}

/** It does not suggest reopening the agent, because opening follows a symlink left at that path. */
export function replacedReason(objects: AgentDockerObjects): string {
  const directory =
    objects.dockerWorkspaceVolume()?.workspaceDirectory ??
    objects.workspaceDirectoryIdentity()?.realPath;
  return `the workspace directory "${directory}" was moved or replaced since the agent was opened; restore the original directory`;
}
