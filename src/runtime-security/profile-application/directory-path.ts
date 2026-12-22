import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { describeError } from "../error-description.ts";

/**
 * The validated canonical directory path value object, its directory roles, and directory
 * containment checks.
 */

declare const directoryPathBrand: unique symbol;

/**
 * An existing directory that was absolute and canonical when it was constructed.
 *
 * The type records that validation moment only. Later filesystem changes are not prevented, and
 * nono and the OS still enforce access. Raw SDK directory strings must pass through
 * `resolveDirectoryPath` before internal scope, containment, or launch APIs accept them.
 */
export type DirectoryPath = string & { readonly [directoryPathBrand]: "DirectoryPath" };

/** Names the directory in diagnostics produced while resolving it. */
export type DirectoryRole =
  | "agent working directory"
  | "workspace directory"
  | "Paseo home directory"
  | "OpenCode runtime directory"
  | "buildx directory"
  | "Docker client configuration directory"
  | "git directory"
  | "git common directory"
  | "GitHub CLI configuration directory";

/** A candidate directory tested for containment within a scope directory. */
export interface DirectoryContainment {
  /** The directory whose subtree bounds the candidate. */
  readonly scope: DirectoryPath;
  /** The directory tested for containment. */
  readonly candidate: DirectoryPath;
}

/**
 * Resolves an existing directory into its canonical `DirectoryPath`.
 *
 * Throws when the path is relative, missing, or not a directory, or when it cannot be resolved or
 * inspected. The `directoryRole` names the directory in those diagnostics.
 */
export async function resolveDirectoryPath(
  directory: string,
  directoryRole: DirectoryRole,
): Promise<DirectoryPath> {
  if (!isAbsolute(directory)) {
    throw new Error(
      `The ${directoryRole} "${directory}" is not an absolute path. Use an absolute directory path.`,
    );
  }

  let canonical: string;
  try {
    canonical = await realpath(directory);
  } catch (error) {
    if (isMissingPathError(error)) {
      throw new Error(
        `The ${directoryRole} "${directory}" does not exist. Choose an existing directory.`,
      );
    }
    throw new Error(
      `The ${directoryRole} "${directory}" cannot be resolved: ${describeError(error)}. ` +
        "Check the directory and its permissions.",
    );
  }

  const entry = await stat(canonical).catch((error: unknown): never => {
    throw new Error(
      `The ${directoryRole} "${directory}" cannot be inspected: ${describeError(error)}. ` +
        "Check the directory and its permissions.",
    );
  });
  if (!entry.isDirectory()) {
    throw new Error(`The ${directoryRole} "${directory}" is not a directory. Choose a directory.`);
  }
  return canonical as DirectoryPath;
}

/**
 * Reports whether `candidate` is `scope` itself or a directory beneath it.
 *
 * Both inputs are already canonical, so a textual prefix or a child named like a parent reference
 * cannot be mistaken for containment.
 */
export function isWithinDirectory({ scope, candidate }: DirectoryContainment): boolean {
  const difference = relative(scope, candidate);
  if (difference === "") {
    return true;
  }
  return !isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`);
}

function isMissingPathError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  return error.code === "ENOENT" || error.code === "ENOTDIR";
}
