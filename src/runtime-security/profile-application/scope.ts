import { type DirectoryPath, isWithinDirectory } from "./directory-path.ts";

/** The validated directories considered when selecting a profile scope. */
export interface WorkspaceScopeInput {
  /** The attached workspace's directory, or `null` when the agent has no workspace. */
  readonly workspaceDirectory: DirectoryPath | null;
  /** The directory the agent was asked to open in. */
  readonly requestedDirectory: DirectoryPath;
}

/**
 * Selects the directory scope for profile application.
 *
 * An attached workspace supplies the scope for local projects and linked worktrees, and the
 * requested directory must resolve inside it. A standalone agent has no workspace and uses its
 * requested directory. Throws when the requested directory falls outside the workspace so the
 * launch is refused rather than granted a wider scope.
 */
export function resolveWorkspaceScope({
  workspaceDirectory,
  requestedDirectory,
}: WorkspaceScopeInput): DirectoryPath {
  if (workspaceDirectory === null) {
    return requestedDirectory;
  }
  if (!isWithinDirectory({ scope: workspaceDirectory, candidate: requestedDirectory })) {
    throw new Error(
      `The agent working directory "${requestedDirectory}" is outside the workspace directory "${workspaceDirectory}". ` +
        "Reopen the agent from a directory inside its workspace.",
    );
  }
  return workspaceDirectory;
}
