import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { resolveOpenCodeRuntimeDirectory } from "./opencode-runtime-directory.ts";
import { resolveGitReadDirectories } from "./git-directory.ts";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";
import { buildNonoLaunchCommand } from "./nono.ts";
import { resolveWorkspaceScope } from "./scope.ts";

const OPENCODE_PROVIDER = "opencode";

/**
 * Applies nono's official OpenCode profile to an `agent.open.before` request.
 *
 * Only openings of the built-in `opencode` provider are changed. The workspace attached to the
 * request supplies the filesystem scope, or the requested directory does when the agent has no
 * workspace. The OpenCode runtime directory is resolved beneath the trusted Paseo home directory
 * and added as a read-only launch grant. A linked worktree's git directory and git common
 * directory are added as read-only grants when discovery finds them outside that scope, so
 * read-only git works in the sandbox; failed discovery adds nothing and never refuses the
 * opening. A missing workspace, an inconsistent Paseo home path, a Paseo home without an
 * OpenCode runtime directory, or an unavailable nono prerequisite rejects the opening. Other
 * providers, and every unrelated request field, pass through unchanged.
 */
export async function applyProfile(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
): Promise<PluginSessionOpenRequest> {
  if (request.provider !== OPENCODE_PROVIDER) {
    return request;
  }

  const workspaceDirectory = await resolveWorkspaceDirectory(request, context);
  const requestedDirectory = await resolveDirectoryPath(request.cwd, "agent working directory");
  const scope = resolveWorkspaceScope({ workspaceDirectory, requestedDirectory });
  const openCodeRuntimeDirectory = await resolveOpenCodeRuntimeDirectory();
  const gitReadDirectories = await resolveGitReadDirectories(scope);
  const launch = await buildNonoLaunchCommand(
    { scope, openCodeRuntimeDirectory, gitReadDirectories },
    { signal: context.signal },
  );

  // An earlier `agent.open.before` hook may already have set `wrap`; the SDK requires a later hook
  // to return the same wrap or fail the opening.
  if (request.wrap !== undefined) {
    if (!launchWrapsMatch(request.wrap, launch)) {
      throw new Error(
        'The agent already has different launch arguments in "wrap". ' +
          "Close and reopen the agent without the conflicting launch arguments.",
      );
    }
    return request;
  }

  return { ...request, wrap: launch };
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

function launchWrapsMatch(existing: readonly string[], launch: readonly string[]): boolean {
  return (
    existing.length === launch.length &&
    existing.every((argument, index) => argument === launch[index])
  );
}
