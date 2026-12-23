import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";
import { resolveWorkspaceScope } from "./scope.ts";

/** Resolves the directory a nono profile is applied to from Paseo's request to open an agent. */

/**
 * The attached workspace's directory, or the requested directory for an agent without a
 * workspace. Rejects when the workspace reports no directory or the requested one lies outside it.
 */
export async function resolveProfileScope(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
): Promise<DirectoryPath> {
  const workspaceDirectory = await resolveWorkspaceDirectory(request, context);
  const requestedDirectory = await resolveDirectoryPath(request.cwd, "agent working directory");
  return resolveWorkspaceScope({ workspaceDirectory, requestedDirectory });
}

async function resolveWorkspaceDirectory(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
): Promise<DirectoryPath | null> {
  if (request.workspaceId === null) {
    return null;
  }

  const workspace = await context.paseo.workspaces.ref(request.workspaceId).refresh();
  // The refreshed workspace descriptor names the attached directory `workspaceDirectory`.
  if (typeof workspace?.workspaceDirectory !== "string" || workspace.workspaceDirectory === "") {
    throw new Error(
      `Cannot determine the directory of workspace "${request.workspaceId}". ` +
        "Refresh the workspace or reopen the agent from a valid workspace directory.",
    );
  }
  return resolveDirectoryPath(workspace.workspaceDirectory, "workspace directory");
}
