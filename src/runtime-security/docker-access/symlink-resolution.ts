import { readlink, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseAbsolutePath, type AbsolutePath } from "../absolute-path.ts";
import { hasErrorCode } from "../error-code.ts";
import { parseResolvedPath, type ResolvedPath } from "./resolved-path.ts";

/** Resolves a host path with every symlink followed, also when the path does not exist. */

export interface SymlinkResolution {
  readonly path: ResolvedPath;
  readonly exists: boolean;
}

const MAXIMUM_FOLLOWED_LINKS = 40;

/**
 * Follows symlinks, including ones whose target is missing. For a
 * missing path the nearest existing parent is resolved. Rejects for loops, a file used as a
 * directory, and unreadable parents.
 */
export function resolveSymlinks(path: AbsolutePath): Promise<SymlinkResolution> {
  return resolveFrom(path, 0);
}

async function resolveFrom(path: AbsolutePath, followed: number): Promise<SymlinkResolution> {
  try {
    return { path: resolved(await realpath(path)), exists: true };
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) throw error;
  }
  const parent = absolute(dirname(path));
  if (parent === path) return { path: resolved(path), exists: false };
  const holder = await resolveFrom(parent, followed);
  const candidate = absolute(join(holder.path, basename(path)));
  const target = await linkTargetOf(candidate);
  if (target === null) return { path: resolved(candidate), exists: false };
  if (followed >= MAXIMUM_FOLLOWED_LINKS) {
    throw new Error(`too many symbolic links at ${candidate}`);
  }
  return resolveFrom(absolute(resolve(holder.path, target)), followed + 1);
}

/** The target of the symlink at `path`, or `null` when there is no symlink there. */
async function linkTargetOf(path: AbsolutePath): Promise<string | null> {
  try {
    return await readlink(path);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT") || hasErrorCode(error, "EINVAL")) return null;
    throw error;
  }
}

function resolved(path: string): ResolvedPath {
  const parsed = parseResolvedPath(path);
  if (parsed === null) throw new Error(`"${path}" is not a normalised absolute path`);
  return parsed;
}

function absolute(path: string): AbsolutePath {
  const parsed = parseAbsolutePath(path);
  if (parsed === null) throw new Error(`"${path}" is not an absolute path`);
  return parsed;
}
