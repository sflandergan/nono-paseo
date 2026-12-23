import { parseAbsolutePath, isPathWithin, type AbsolutePath } from "../../absolute-path.ts";
import { describeError } from "../../error-description.ts";
import { hasErrorCode } from "../../error-code.ts";
import { resolveSymlinks } from "../symlink-resolution.ts";

/** Finds a path nono denies that would be exposed by mounting the workspace directory. */

const FIRST_WILDCARD = /[*?[{]/;

/**
 * The first denied path or pattern that reaches into the workspace directory, or `null`. Rejects
 * when a denied path cannot be resolved, because it may lead into the workspace directory.
 */
export async function findDeniedPathInWorkspace(
  deniedPaths: readonly string[],
  workspaceDirectory: AbsolutePath,
): Promise<string | null> {
  for (const deniedPath of deniedPaths) {
    if (await reachesInto(deniedPath, workspaceDirectory)) return deniedPath;
  }
  return null;
}

/**
 * A path reaches in when it lies inside the workspace directory, as written or with symlinks
 * resolved. A pattern is judged by the directory holding its first wildcard, which reaches in
 * when it lies inside the workspace directory or is one of its parents. A relative entry cannot be
 * judged and counts as reaching in.
 */
async function reachesInto(deniedPath: string, workspaceDirectory: AbsolutePath): Promise<boolean> {
  const wildcard = deniedPath.search(FIRST_WILDCARD);
  const judged = parseAbsolutePath(
    wildcard === -1 ? deniedPath : deniedPath.slice(0, deniedPath.lastIndexOf("/", wildcard) + 1),
  );
  if (judged === null) return true;
  const forms = await writtenAndResolved(judged);
  return forms.some(
    (path) =>
      isPathWithin(workspaceDirectory, path) ||
      (wildcard !== -1 && isPathWithin(path, workspaceDirectory)),
  );
}

async function writtenAndResolved(written: AbsolutePath): Promise<readonly AbsolutePath[]> {
  try {
    return [written, (await resolveSymlinks(written)).path];
  } catch (error) {
    // Nothing can exist below a file, so only the written form matters.
    if (hasErrorCode(error, "ENOTDIR")) return [written];
    throw new Error(`the denied path "${written}" cannot be resolved: ${describeError(error)}`);
  }
}
