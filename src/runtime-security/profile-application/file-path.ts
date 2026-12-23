import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { describeError } from "../error-description.ts";

/**
 * The validated canonical file path value object and its file roles.
 */

declare const filePathBrand: unique symbol;

/**
 * An existing regular file that was absolute and canonical when it was constructed.
 *
 * The type records that validation moment only. Later filesystem changes are not prevented, and
 * nono and the OS still enforce access. Raw file path strings must pass through `resolveFilePath`
 * before internal launch APIs accept them.
 */
export type FilePath = string & { readonly [filePathBrand]: "FilePath" };

/** Names the file in diagnostics produced while resolving it. */
export type FileRole = "Docker CLI plugin" | "nono executable";

/**
 * Resolves an existing regular file into its canonical `FilePath`.
 *
 * Throws when the path is relative, missing, or not a regular file, or when it cannot be resolved
 * or inspected. The `fileRole` names the file in those diagnostics.
 */
export async function resolveFilePath(file: string, fileRole: FileRole): Promise<FilePath> {
  if (!isAbsolute(file)) {
    throw new Error(
      `The ${fileRole} "${file}" is not an absolute path. Use an absolute file path.`,
    );
  }

  let canonical: string;
  try {
    canonical = await realpath(file);
  } catch (error) {
    if (isMissingPathError(error)) {
      throw new Error(`The ${fileRole} "${file}" does not exist. Choose an existing file.`);
    }
    throw new Error(
      `The ${fileRole} "${file}" cannot be resolved: ${describeError(error)}. ` +
        "Check the file and its permissions.",
    );
  }

  const entry = await stat(canonical).catch((error: unknown): never => {
    throw new Error(
      `The ${fileRole} "${file}" cannot be inspected: ${describeError(error)}. ` +
        "Check the file and its permissions.",
    );
  });
  if (!entry.isFile()) {
    throw new Error(`The ${fileRole} "${file}" is not a file. Choose a file.`);
  }
  return canonical as FilePath;
}

function isMissingPathError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  return error.code === "ENOENT" || error.code === "ENOTDIR";
}
