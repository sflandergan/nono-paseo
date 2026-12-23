import type { AbsolutePath } from "../../absolute-path.ts";

/**
 * Whether an agent may use Docker workspace mounts, with the workspace directory they are limited
 * to or the reason they are refused.
 */

export type MountPermission =
  | { readonly allowed: true; readonly workspaceDirectory: AbsolutePath }
  | { readonly allowed: false; readonly reason: string };

/** The permission until the check has run for the current opening of the agent. */
export const MOUNT_PERMISSION_NOT_CHECKED: MountPermission = {
  allowed: false,
  reason: "permission has not been checked yet; it is checked when Paseo opens the agent",
};
