import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { type DirectoryPath, isWithinDirectory } from "./directory-path.ts";
import type { FilePath } from "./file-path.ts";
import type { GitDirectories } from "./git-directory.ts";
import type { OpenCodeProfile } from "./opencode-profile.ts";

/** Assembles the nono launch command that runs an OpenCode agent in its sandbox. */

/** The validated directories that bound a nono launch. */
export interface BuildNonoLaunchCommandInput {
  /** The canonical nono executable that starts the sandbox. */
  readonly nonoExecutable: FilePath;
  /** The workspace directory that receives recursive read and write access. */
  readonly scope: DirectoryPath;
  /** The official pack name or validated OpenCode Playwright profile path prepared for this launch. */
  readonly profile: OpenCodeProfile;
  /** Paseo's OpenCode runtime directory, which receives read access only. */
  readonly openCodeRuntimeDirectory: DirectoryPath;
  /**
   * The worktree's discovered git directories, or `null` when discovery found none usable.
   * Each one outside the scope gains a launch grant; `null` means no git grants, producing
   * exactly the vector without them.
   */
  readonly gitDirectories: GitDirectories | null;
  /**
   * The host's GitHub CLI configuration directory, which receives read access only so sandboxed
   * `gh` can read its settings and account login; `null` when no usable directory was found,
   * producing exactly the vector without it.
   */
  readonly gitHubCliConfigurationDirectory: DirectoryPath | null;
  /**
   * The per-agent Docker daemon proxy socket path, or `null` when Docker access is not
   * listening for this agent. When present, the launch gains a connect-only
   * `--allow-unix-socket` grant for exactly this socket; `null` means the vector is exactly
   * as without Docker access.
   */
  readonly dockerProxySocketPath: string | null;
  /**
   * The agent's buildx directory, which receives read-write access so buildx can keep its state;
   * `null` means no buildx builder definition.
   */
  readonly buildxDirectory: DirectoryPath | null;
  /**
   * The agent's Docker client configuration directory, which receives read-write access so the
   * Docker CLI can use its client configuration and Docker CLI plugin links; `null` means no
   * Docker client configuration directory was prepared.
   */
  readonly dockerClientConfigurationDirectory: DirectoryPath | null;
  /**
   * The resolved files of the Docker CLI plugins linked into that directory; each receives
   * read-only single-file access so the sandboxed Docker CLI can execute it through its link.
   * Empty when no Docker CLI plugin was linked.
   */
  readonly dockerCliPluginFiles: readonly FilePath[];
}

/**
 * Builds the executable and launch arguments that run an OpenCode harness under nono. Performs no
 * I/O: the caller has found nono and prepared `input.profile`. Each path is one literal argument.
 * Directories already covered by the scope's read-write grant get no grant of their own; the
 * fields of the input describe the other grants.
 */
export function buildNonoLaunchCommand(input: BuildNonoLaunchCommandInput): PluginLaunchWrap {
  const { scope, openCodeRuntimeDirectory, gitDirectories, gitHubCliConfigurationDirectory } =
    input;
  return [
    input.nonoExecutable,
    "run",
    "--silent",
    "--profile",
    input.profile,
    "--workdir",
    scope,
    "--allow",
    scope,
    "--allow",
    "/tmp",
    "--read",
    openCodeRuntimeDirectory,
    ...gitDirectoryArguments(scope, gitDirectories),
    ...(gitHubCliConfigurationDirectory === null
      ? []
      : grantOutsideScope(scope, "--read", gitHubCliConfigurationDirectory)),
    ...dockerGrantArguments(input),
    "--",
  ];
}

/**
 * The Docker grants of one launch: read-write for the Docker client configuration directory,
 * read-only per Docker CLI plugin file, read-write for the buildx directory, and connect-only
 * for the Docker daemon proxy socket, each only when present.
 */
function dockerGrantArguments(
  input: Pick<
    BuildNonoLaunchCommandInput,
    | "dockerClientConfigurationDirectory"
    | "dockerCliPluginFiles"
    | "buildxDirectory"
    | "dockerProxySocketPath"
  >,
): string[] {
  return [
    ...(input.dockerClientConfigurationDirectory === null
      ? []
      : ["--allow", input.dockerClientConfigurationDirectory]),
    ...input.dockerCliPluginFiles.flatMap((dockerCliPluginFile) => [
      "--read-file",
      dockerCliPluginFile,
    ]),
    ...(input.buildxDirectory === null ? [] : ["--allow", input.buildxDirectory]),
    ...(input.dockerProxySocketPath ? ["--allow-unix-socket", input.dockerProxySocketPath] : []),
  ];
}

/**
 * Renders a worktree's git directories as launch grants. A directory inside the scope gets no
 * argument; the scope's read-write grant already covers it.
 *
 * A linked worktree's git common directory is granted read-write as one grant: it contains the
 * git directory under `worktrees/`, and ref transactions that lock `packed-refs` in its root must
 * succeed. This makes the shared git configuration agent-writable, as accepted in ADR 0002.
 *
 * A main worktree reaches this only when its `.git` file names a git directory elsewhere, such
 * as a submodule's `.git/modules/<name>` or a separate git directory. That git directory holds
 * its own shared git configuration (`config`, `hooks/`) next to its history, so it cannot be
 * split, and it may serve linked worktrees of its own. Its single grant therefore stays
 * read-only and git writes there fail by design (issue #31 tracks revisiting this).
 */
function gitDirectoryArguments(
  scope: DirectoryPath,
  gitDirectories: GitDirectories | null,
): readonly string[] {
  if (gitDirectories === null) {
    return [];
  }
  if (gitDirectories.worktree === "main") {
    return grantOutsideScope(scope, "--read", gitDirectories.gitDirectory);
  }
  return grantOutsideScope(scope, "--allow", gitDirectories.gitCommonDirectory);
}

function grantOutsideScope(
  scope: DirectoryPath,
  flag: "--allow" | "--read",
  directory: DirectoryPath,
): readonly string[] {
  return isWithinDirectory({ scope, candidate: directory }) ? [] : [flag, directory];
}
