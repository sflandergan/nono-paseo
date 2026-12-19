import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { isSupportedProvider } from "../supported-provider.ts";
import type { UnixSocketPath } from "../docker-access/unix-socket-path.ts";
import { resolveOpenCodeRuntimeDirectory } from "./opencode-runtime-directory.ts";
import { type GitDirectories, resolveGitDirectories } from "./git-directory.ts";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";
import { buildNonoLaunchCommand } from "./nono.ts";
import { resolveWorkspaceScope } from "./scope.ts";

/**
 * Applies the nono OpenCode profile to an agent opening: workspace scope, OpenCode runtime and
 * git grants, and the optional Docker daemon proxy socket grant.
 */

/** Optional additions an opening of a supported provider may carry. */
export interface ApplyProfileOptions {
  /**
   * The agent's Docker daemon proxy socket, when Docker access is listening for this agent.
   * Supplied together with its environment or not at all; `null`/absent leaves the launch
   * vector and environment exactly as without it.
   */
  readonly dockerDaemonProxySocket?: UnixSocketPath | null;
}

/**
 * Applies nono's official OpenCode profile to an `agent.open.before` request.
 *
 * Only openings of a supported provider are changed. The workspace attached to the request supplies
 * the filesystem scope, or the requested directory does when the agent has no workspace. The
 * OpenCode runtime directory is resolved beneath the trusted Paseo home directory and added as a
 * read-only launch grant. A linked worktree's git common directory is added as one read-write
 * grant when discovery finds it outside that scope; a git directory without a `commondir` file
 * keeps a single read-only grant. Failed discovery adds nothing and never refuses the opening. A
 * missing workspace, an inconsistent Paseo home path, a Paseo home without an OpenCode runtime
 * directory, or an unavailable nono prerequisite rejects the opening. When a Docker daemon proxy
 * socket is supplied for this agent, the launch also gains a connect-only grant for that socket
 * and the matching `DOCKER_HOST` environment; without one, the launch is the same as a
 * profile-only opening. Other providers, and every unrelated request field, pass through
 * unchanged.
 */
export async function applyProfile(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
  options: ApplyProfileOptions = {},
): Promise<PluginSessionOpenRequest> {
  if (!isSupportedProvider(request)) {
    return request;
  }

  const workspaceDirectory = await resolveWorkspaceDirectory(request, context);
  const requestedDirectory = await resolveDirectoryPath(request.cwd, "agent working directory");
  const scope = resolveWorkspaceScope({ workspaceDirectory, requestedDirectory });
  const openCodeRuntimeDirectory = await resolveOpenCodeRuntimeDirectory();
  const gitDirectories = await findGitDirectories(scope);
  const dockerDaemonProxySocket = options.dockerDaemonProxySocket ?? undefined;
  const launch = await buildNonoLaunchCommand(
    {
      scope,
      openCodeRuntimeDirectory,
      gitDirectories,
      dockerProxySocketPath: dockerDaemonProxySocket,
    },
    { signal: context.signal },
  );
  const dockerEnvironment = dockerEnvironmentForSocket(dockerDaemonProxySocket ?? null);

  // An earlier `agent.open.before` hook may already have set `wrap`; the SDK requires a later hook
  // to return the same wrap or fail the opening.
  if (request.wrap !== undefined) {
    if (!launchWrapsMatch(request.wrap, launch)) {
      throw new Error(
        'The agent already has different launch arguments in "wrap". ' +
          "Close and reopen the agent without the conflicting launch arguments.",
      );
    }
    return { ...request, env: { ...request.env, ...dockerEnvironment } };
  }

  return { ...request, wrap: launch, env: { ...request.env, ...dockerEnvironment } };
}

/**
 * Finds the git directories to grant for the scope. Any failure while looking is treated as
 * "none found": a doubtful git directory must never refuse the opening, and no grant follows
 * from it.
 */
async function findGitDirectories(scope: DirectoryPath): Promise<GitDirectories | undefined> {
  try {
    return (await resolveGitDirectories(scope)) ?? undefined;
  } catch {
    return undefined;
  }
}

async function resolveWorkspaceDirectory(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
): Promise<DirectoryPath | null> {
  if (request.workspaceId === null) {
    return null;
  }

  const workspace = await context.paseo.workspaces.ref(request.workspaceId).refresh();
  // The refreshed workspace descriptor names the attached directory `workspaceDirectory`.
  if (typeof workspace?.workspaceDirectory !== "string" || workspace.workspaceDirectory === "") {
    throw new Error(
      `Cannot determine the directory of workspace "${request.workspaceId}". ` +
        "Refresh the workspace or reopen the agent from a valid workspace directory.",
    );
  }
  return resolveDirectoryPath(workspace.workspaceDirectory, "workspace directory");
}

function launchWrapsMatch(existing: readonly string[], launch: readonly string[]): boolean {
  return (
    existing.length === launch.length &&
    existing.every((argument, index) => argument === launch[index])
  );
}

function dockerEnvironmentForSocket(socketPath: string | null): Readonly<Record<string, string>> {
  if (socketPath === null) {
    return {};
  }
  return {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    DOCKER_BUILDKIT: "0",
  };
}
