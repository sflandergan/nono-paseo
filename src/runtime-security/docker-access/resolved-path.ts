import { parseAbsolutePath, type AbsolutePath } from "../absolute-path.ts";

/** An absolute, normalised host path with its symlinks followed; it may not exist. */

declare const resolvedPathBrand: unique symbol;

/**
 * Kept apart from `AbsolutePath`, so that the Docker request policy cannot judge a path whose
 * symlinks were not followed: such a path can look inside the workspace directory and lead out.
 */
export type ResolvedPath = AbsolutePath & { readonly [resolvedPathBrand]: "ResolvedPath" };

/**
 * A normalised absolute path, or `null`. It cannot check that symlinks were followed; the caller
 * vouches for that. Production code gets resolved paths from `resolveSymlinks`.
 */
export function parseResolvedPath(path: unknown): ResolvedPath | null {
  return typeof path === "string" && parseAbsolutePath(path) === path
    ? (path as ResolvedPath)
    : null;
}
