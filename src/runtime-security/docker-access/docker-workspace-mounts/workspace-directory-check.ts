import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import { isUnchanged } from "./workspace-directory-identity.ts";

/** Whether an agent's workspace directory may still be opened through Docker. */

/**
 * Why Docker may not open the workspace directory, or `null` when it may. It may when the
 * directory of the recorded identity is unchanged and the Docker workspace volume, if there is
 * one, is bound to that same path. No reason suggests reopening the agent, because opening follows
 * a symlink left at that path.
 */
export async function workspaceDirectoryRefusal(
  objects: AgentDockerObjects,
): Promise<string | null> {
  const identity = objects.workspaceDirectoryIdentity();
  if (identity === null) {
    return "the workspace directory could not be identified when the agent was opened";
  }
  const bound = objects.dockerWorkspaceVolume()?.workspaceDirectory ?? identity.realPath;
  if (bound !== identity.realPath) {
    return `the agent was opened with the workspace directory "${identity.realPath}", but its Docker workspace volume is bound to "${bound}"; restore "${bound}" as its workspace directory, or archive the agent`;
  }
  return (await isUnchanged(identity))
    ? null
    : `the workspace directory "${bound}" was moved or replaced since the agent was opened; restore the original directory`;
}
