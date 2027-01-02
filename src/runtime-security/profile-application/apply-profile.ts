import type { PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { isSupportedProvider } from "../supported-provider.ts";
import type { AgentLaunchDockerAccess } from "../docker-access/agent-launch-docker-access.ts";
import type { PluginLogger } from "../plugin-logger.ts";
import { resolveOpenCodeRuntimeDirectory } from "./opencode-runtime-directory.ts";
import { type GitDirectories, resolveGitDirectories } from "./git-directory.ts";
import { resolveGitHubCliConfigurationDirectory } from "./github-cli-configuration-directory.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { buildNonoLaunchCommand } from "./nono.ts";
import { checkPackAndPrepareProfile, type PreparedProfile } from "./prepared-profile.ts";
import { resolveProfileScope } from "./profile-scope.ts";

/**
 * Applies the nono OpenCode profile to an agent opening: workspace scope, OpenCode runtime, git,
 * and GitHub CLI configuration grants, and the optional Docker access grants and environment.
 */

/** Additions an opening of a supported provider may carry. */
export interface ApplyProfileOptions {
  /**
   * The agent's Docker access for this launch; `null` means no Docker access. Its socket adds a
   * connect-only grant and `DOCKER_HOST`. Its Docker client configuration directory, when
   * prepared, adds a read-write grant and `DOCKER_CONFIG`, independently of the buildx builder
   * definition, and each of its linked Docker CLI plugin files adds a read-only file grant. A
   * buildx builder definition adds a read-write grant for its directory plus `BUILDX_CONFIG`
   * and `BUILDX_BUILDER`; without one the launch keeps `DOCKER_BUILDKIT=0`, so builds use the
   * legacy builder.
   */
  readonly docker: AgentLaunchDockerAccess | null;
  /** The time by which the launch must be ready, in epoch milliseconds; Paseo's hook budget. */
  readonly deadline: number;
  /**
   * Receives the single warning when macOS profile-file preparation falls back to the official
   * OpenCode pack.
   */
  readonly logger: PluginLogger;
  /** Overrides the host platform in tests. */
  readonly platform?: NodeJS.Platform;
  /**
   * The directory the profile is applied to: the workspace directory, or the requested directory
   * for an agent without a workspace. The agent may start in a subdirectory of it. Resolved from
   * the request when omitted.
   */
  readonly scope?: DirectoryPath;
  /** The profile prepared for this opening; prepared from the other options when omitted. */
  readonly preparedProfile?: PreparedProfile;
}

/**
 * Applies nono's profile for the current platform to an `agent.open.before` request: the OpenCode
 * Playwright profile on macOS and the official OpenCode profile elsewhere, falling back to the
 * official OpenCode pack after a warned profile-file preparation failure.
 *
 * Only openings of a supported provider are changed. The workspace attached to the request supplies
 * the filesystem scope, or the requested directory does when the agent has no workspace. The
 * profile prepared for this opening supplies the nono executable and profile; when omitted, they
 * are prepared here, checking the official OpenCode pack before the launch is built. The
 * OpenCode runtime directory is resolved beneath the trusted Paseo home directory and added as a
 * read-only launch grant. A linked worktree's git common directory is added as one read-write
 * grant when discovery finds it outside that scope; a git directory without a `commondir` file
 * keeps a single read-only grant. Failed discovery adds nothing and never refuses the opening.
 * The GitHub CLI configuration directory is resolved from the plugin's trusted environment, as
 * `gh` resolves it, and added as a read-only grant when it exists outside the scope; failed
 * resolution adds nothing, never refuses the opening, and changes no environment. A missing
 * workspace, an inconsistent Paseo home path, a Paseo home without an OpenCode runtime
 * directory, or an unavailable nono prerequisite rejects the opening. When Docker access is
 * supplied for this agent, the launch also gains a connect-only grant for its daemon proxy socket
 * and the matching `DOCKER_HOST` environment; a prepared Docker client configuration directory
 * adds a read-write grant, one read-only file grant per linked Docker CLI plugin file, and
 * `DOCKER_CONFIG`; its buildx builder definition adds a read-write grant for its directory plus
 * `BUILDX_CONFIG` and `BUILDX_BUILDER`, while without one the launch keeps `DOCKER_BUILDKIT=0`
 * so builds use the legacy builder. Without Docker access, the launch is the same as a
 * profile-only opening. Other providers, and every unrelated request field, pass through
 * unchanged.
 */
export async function applyProfile(
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
  options: ApplyProfileOptions,
): Promise<PluginSessionOpenRequest> {
  if (!isSupportedProvider(request)) {
    return request;
  }

  const scope = options.scope ?? (await resolveProfileScope(request, context));
  const { nonoExecutable, profile } =
    options.preparedProfile ??
    (await checkPackAndPrepareProfile({
      logger: options.logger,
      signal: context.signal,
      deadline: options.deadline,
      platform: options.platform,
    }));
  const openCodeRuntimeDirectory = await resolveOpenCodeRuntimeDirectory();
  const gitDirectories = await findGitDirectories(scope);
  const gitHubCliConfigurationDirectory = await resolveGitHubCliConfigurationDirectory();
  const launch = buildNonoLaunchCommand({
    nonoExecutable,
    scope,
    profile,
    openCodeRuntimeDirectory,
    gitDirectories,
    gitHubCliConfigurationDirectory,
    dockerProxySocketPath: options.docker?.socketPath ?? null,
    buildxDirectory: options.docker?.buildx?.directory ?? null,
    dockerClientConfigurationDirectory:
      options.docker?.dockerClientConfigurationDirectory?.path ?? null,
    dockerCliPluginFiles:
      options.docker?.dockerClientConfigurationDirectory?.dockerCliPluginFiles ?? [],
  });
  const dockerEnvironment = dockerEnvironmentFor(options.docker);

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
async function findGitDirectories(scope: DirectoryPath): Promise<GitDirectories | null> {
  try {
    return await resolveGitDirectories(scope);
  } catch {
    return null;
  }
}

function launchWrapsMatch(existing: readonly string[], launch: readonly string[]): boolean {
  return (
    existing.length === launch.length &&
    existing.every((argument, index) => argument === launch[index])
  );
}

function dockerEnvironmentFor(
  docker: AgentLaunchDockerAccess | null,
): Readonly<Record<string, string>> {
  if (docker === null) {
    return {};
  }
  return {
    DOCKER_HOST: `unix://${docker.socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    // The sandbox has no writable `$HOME/.docker`, so the Docker CLI's client configuration —
    // including its `cli-plugins/` links — lives in the per-agent Docker client configuration
    // directory the launch already grants read-write. It is set whenever that directory was
    // prepared, independent of the buildx builder definition below.
    ...(docker.dockerClientConfigurationDirectory === null
      ? {}
      : { DOCKER_CONFIG: docker.dockerClientConfigurationDirectory.path }),
    // Without a buildx builder definition BuildKit has nowhere to run, so builds stay on the
    // legacy builder the Docker daemon proxy still supports.
    ...(docker.buildx === null
      ? { DOCKER_BUILDKIT: "0" }
      : {
          BUILDX_CONFIG: docker.buildx.directory,
          BUILDX_BUILDER: docker.buildx.builderName,
        }),
  };
}
