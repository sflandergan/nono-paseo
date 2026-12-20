import { randomBytes } from "node:crypto";

export const FIXTURE_MODEL_PORT = 45123;
export const WORKTREE = "/work/worktrees/agent";
export const GIT_DIRECTORY = "/work/source/.git/worktrees/agent";
export const GIT_COMMON_DIRECTORY = "/work/source/.git";
export const SOURCE_CHECKOUT = "/work/source";
export const DENIED_HOME = "/home/paseo/denied-home.txt";
export const DENIED_SIBLING = "/work/sibling/denied-sibling.txt";
export const HOME_LINK = `${WORKTREE}/home-link.txt`;
export const TMP_LINK = `${WORKTREE}/tmp-link.txt`;
export const GITHUB_CLI_CONFIGURATION_DIRECTORY = "/home/paseo/.config/gh";
export const PROVIDER = "opencode/fixture/scripted";

/** Returns `prefix` plus a random suffix so concurrent fixtures never collide. */
export function uniqueName(prefix: string): string {
  return `${prefix}-${randomBytes(6).toString("hex")}`;
}
