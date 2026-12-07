import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";

/**
 * Selects the canonical directory scope for profile application.
 *
 * An attached workspace supplies the scope for both local projects and linked worktrees, and the
 * requested directory must resolve inside it. A standalone agent uses its requested directory.
 * Existing paths are canonicalized before comparison, so symlinks cannot widen the granted scope,
 * and a child such as `..cache` is not mistaken for a parent reference. Throws when a path is
 * missing, is not a directory, or falls outside the workspace so the launch is refused rather
 * than granted a wider scope.
 */
export async function resolveProfileScope(
  workspaceDirectory: string | null,
  requestedDirectory: string,
): Promise<string> {
  const requested = await canonicalDirectory(requestedDirectory, "agent working directory");
  if (workspaceDirectory === null) {
    return requested;
  }

  const workspace = await canonicalDirectory(workspaceDirectory, "workspace directory");
  if (!isWithin(workspace, requested)) {
    throw new Error(
      `The agent working directory "${requested}" is outside the workspace directory "${workspace}". ` +
        "Reopen the agent from a directory inside its workspace.",
    );
  }
  return workspace;
}

function isWithin(scope: string, candidate: string): boolean {
  const difference = relative(scope, candidate);
  if (difference === "") {
    return true;
  }
  return !isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`);
}

async function canonicalDirectory(directory: string, label: string): Promise<string> {
  if (!isAbsolute(directory)) {
    throw new Error(
      `The ${label} "${directory}" is not an absolute path. Use an absolute directory path.`,
    );
  }

  let canonical: string;
  try {
    canonical = await realpath(directory);
  } catch (error) {
    if (isMissingPathError(error)) {
      throw new Error(`The ${label} "${directory}" does not exist. Choose an existing directory.`);
    }
    throw new Error(
      `The ${label} "${directory}" cannot be resolved: ${describeError(error)}. ` +
        "Check the directory and its permissions.",
    );
  }

  const entry = await stat(canonical).catch((error: unknown): never => {
    throw new Error(
      `The ${label} "${directory}" cannot be inspected: ${describeError(error)}. ` +
        "Check the directory and its permissions.",
    );
  });
  if (!entry.isDirectory()) {
    throw new Error(`The ${label} "${directory}" is not a directory. Choose a directory.`);
  }
  return canonical;
}

function isMissingPathError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  return error.code === "ENOENT" || error.code === "ENOTDIR";
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
