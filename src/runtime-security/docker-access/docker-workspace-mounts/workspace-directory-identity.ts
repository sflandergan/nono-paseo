import { lstat, realpath } from "node:fs/promises";
import { parseAbsolutePath, type AbsolutePath } from "../../absolute-path.ts";
import { isJsonObject } from "../../json-object.ts";

/**
 * The Workspace directory identity: what tells one workspace directory apart from another put at
 * the same path.
 */

/** A workspace directory's real path and the device and inode numbers of the directory itself. */
export interface WorkspaceDirectoryIdentity {
  /** The directory may be gone since it was recorded. */
  readonly realPath: AbsolutePath;
  /** A decimal string, because device and inode numbers can exceed 2^53. */
  readonly device: string;
  readonly inode: string;
}

/**
 * The identity of the directory at `directory`; `null` when the path is missing, is not a
 * directory, is a symlink, or no longer resolves to itself.
 */
export async function readWorkspaceDirectoryIdentity(
  directory: AbsolutePath,
): Promise<WorkspaceDirectoryIdentity | null> {
  try {
    const entry = await lstat(directory, { bigint: true });
    if (!entry.isDirectory() || (await realpath(directory)) !== directory) return null;
    return { realPath: directory, device: String(entry.dev), inode: String(entry.ino) };
  } catch {
    return null;
  }
}

/** Whether the recorded directory is still the one at its path. */
export async function isUnchanged(identity: WorkspaceDirectoryIdentity): Promise<boolean> {
  const current = await readWorkspaceDirectoryIdentity(identity.realPath);
  return current !== null && current.device === identity.device && current.inode === identity.inode;
}

/** Restores an identity from the agent's saved file; `null` for anything else. */
export function parseWorkspaceDirectoryIdentity(
  savedIdentity: unknown,
): WorkspaceDirectoryIdentity | null {
  if (!isJsonObject(savedIdentity)) return null;
  const realPath = parseAbsolutePath(savedIdentity["realPath"]);
  const device = savedIdentity["device"];
  const inode = savedIdentity["inode"];
  return realPath !== null && typeof device === "string" && typeof inode === "string"
    ? { realPath, device, inode }
    : null;
}
