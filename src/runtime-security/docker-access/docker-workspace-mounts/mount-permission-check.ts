import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { describeError } from "../../error-description.ts";
import type { DirectoryPath } from "../../profile-application/directory-path.ts";
import {
  readNonoDirectoryAccess,
  type NonoQueryOptions,
} from "../../profile-application/nono-directory-access.ts";
import { findDeniedPathInWorkspace } from "./denied-paths-in-workspace.ts";
import type { MountPermission } from "./mount-permission.ts";
import {
  readWorkspaceDirectoryIdentity,
  type WorkspaceDirectoryIdentity,
} from "./workspace-directory-identity.ts";

/** Checks with nono whether an agent may use Docker workspace mounts. */

/** Never rejects: whatever cannot be determined becomes the reason mounts are refused. */
export async function checkMountPermission(
  workspaceDirectory: DirectoryPath,
  nonoCommand: PluginLaunchWrap,
  options: NonoQueryOptions,
): Promise<{
  readonly identity: WorkspaceDirectoryIdentity | null;
  readonly permission: MountPermission;
}> {
  const identity = await readWorkspaceDirectoryIdentity(workspaceDirectory);
  const reason =
    identity === null
      ? `the workspace directory "${workspaceDirectory}" could not be identified`
      : await refusalReason(workspaceDirectory, nonoCommand, options);
  return {
    identity,
    permission:
      reason === null ? { allowed: true, workspaceDirectory } : { allowed: false, reason },
  };
}

async function refusalReason(
  workspaceDirectory: DirectoryPath,
  nonoCommand: PluginLaunchWrap,
  options: NonoQueryOptions,
): Promise<string | null> {
  try {
    const { access, deniedPaths } = await readNonoDirectoryAccess(
      nonoCommand,
      workspaceDirectory,
      options,
    );
    if (access !== "read+write") {
      return `nono grants ${access === "none" ? "no" : access} access to the workspace directory "${workspaceDirectory}", and read+write is needed`;
    }
    const denied = await findDeniedPathInWorkspace(deniedPaths, workspaceDirectory);
    return denied === null
      ? null
      : `the nono profile denies "${denied}", which reaches into the workspace directory "${workspaceDirectory}"`;
  } catch (error) {
    return `nono's rules for the workspace directory could not be determined: ${describeError(error)}`;
  }
}
