import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { hookDeadlineFrom } from "../hook-budget.ts";
import { HOST_COMMAND_OUTPUT_LIMIT_BYTES } from "../host-command-limits.ts";
import { type DirectoryPath, isWithinDirectory } from "./directory-path.ts";
import type { FilePath } from "./file-path.ts";
import type { GitDirectories } from "./git-directory.ts";

/**
 * Builds the nono launch command for an OpenCode agent: locates nono, ensures its official
 * OpenCode profile, and assembles the sandboxed arguments.
 */

/** The validated directories that bound a nono launch. */
export interface BuildNonoLaunchCommandInput {
  /** The workspace directory that receives recursive read and write access. */
  readonly scope: DirectoryPath;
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

/** Inputs for building a nono launch command. */
export interface BuildNonoLaunchCommandOptions {
  /** Aborts the prerequisite check when Paseo cancels the opening. */
  readonly signal?: AbortSignal;
  /**
   * The time by which the launch must be ready, in epoch milliseconds; defaults to a fresh Paseo
   * hook budget.
   */
  readonly deadline?: number;
}

const OPENCODE_PACK = "nolabs-ai/opencode";
const NONO_EXECUTABLE = "nono";
const PROFILE_CHECK_TIMEOUT_MS = 20_000;
const PACK_PULL_TIMEOUT_MS = 20_000;

/**
 * Builds the executable and launch arguments that run an OpenCode harness under nono.
 *
 * The nono executable is found on the daemon `PATH` and canonicalized. The installed
 * `nolabs-ai/opencode` profile is inspected with `nono profile show`; when the pack is missing, it
 * is pulled once with `nono pull` and inspected again. A missing executable, a failed check or
 * pull, or an unusable profile description refuses the launch with a corrective action. The
 * returned argument array passes the workspace scope and OpenCode runtime directory explicitly,
 * each as one literal argument, plus a launch grant for the git directories outside the scope (see
 * `gitDirectoryArguments`), a read-only grant for the GitHub CLI configuration directory outside
 * the scope when it is not `null`, a read-write grant for the agent's Docker client configuration
 * directory when it is not `null` plus one read-only file grant per Docker CLI plugin file, a
 * read-write grant for the agent's buildx directory when it is not `null`, and, when not `null`,
 * a connect-only grant for the agent's Docker daemon proxy socket, and remains bounded by the
 * Paseo hook budget.
 */
export async function buildNonoLaunchCommand(
  input: BuildNonoLaunchCommandInput,
  options: BuildNonoLaunchCommandOptions = {},
): Promise<PluginLaunchWrap> {
  const executable = await findNonoExecutable();
  const deadline = options.deadline ?? hookDeadlineFrom();
  await ensureOpenCodePack(executable, options.signal, deadline);
  return buildNonoArguments(executable, input);
}

interface NonoOutput {
  readonly stdout: string;
  readonly stderr: string;
}

type ProfileInspection =
  | { readonly status: "usable" }
  | { readonly status: "missing" }
  | { readonly status: "unusable"; readonly error: Error };

/** One pull in progress, shared by concurrent openings of a supported provider. */
let packPull: Promise<void> | undefined;

function buildNonoArguments(
  executable: string,
  input: BuildNonoLaunchCommandInput,
): PluginLaunchWrap {
  const { scope, openCodeRuntimeDirectory, gitDirectories, gitHubCliConfigurationDirectory } =
    input;
  return [
    executable,
    "run",
    "--silent",
    "--profile",
    OPENCODE_PACK,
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

async function findNonoExecutable(): Promise<string> {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (directory === "") {
      continue;
    }
    const candidate = join(directory, NONO_EXECUTABLE);
    try {
      const entry = await stat(candidate);
      if (!entry.isFile()) {
        continue;
      }
      await access(candidate, constants.X_OK);
      return await realpath(candidate);
    } catch {
      // This PATH entry does not contain a usable nono executable.
    }
  }
  throw new Error(
    `nono was not found on the daemon PATH. Install nono and ensure "${NONO_EXECUTABLE}" is ` +
      "available to the Paseo daemon.",
  );
}

async function ensureOpenCodePack(
  executable: string,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<void> {
  const beforePull = await inspectOpenCodeProfile(executable, signal, deadline);
  if (beforePull.status === "usable") {
    return;
  }
  if (beforePull.status === "unusable") {
    throw beforePull.error;
  }

  await pullOpenCodePackOnce(executable, signal, deadline);
  const afterPull = await inspectOpenCodeProfile(executable, signal, deadline);
  if (afterPull.status === "usable") {
    return;
  }
  if (afterPull.status === "unusable") {
    throw new Error(
      `The official nono OpenCode profile "${OPENCODE_PACK}" is unusable after the automatic ` +
        `pull: ${afterPull.error.message}`,
    );
  }
  throw new Error(
    `nono still cannot find the official OpenCode pack "${OPENCODE_PACK}" after pulling it. ` +
      `Inspect it with "nono profile show ${OPENCODE_PACK} --json" and repair it manually with ` +
      `"nono pull ${OPENCODE_PACK}", then retry.`,
  );
}

async function inspectOpenCodeProfile(
  executable: string,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<ProfileInspection> {
  const timeout = remainingTimeout(PROFILE_CHECK_TIMEOUT_MS, deadline);
  let output: NonoOutput;
  try {
    output = await runNono(
      executable,
      ["profile", "show", OPENCODE_PACK, "--json"],
      signal,
      timeout,
    );
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    if (isMissingPackMessage((error as Error & { stderr?: unknown }).stderr)) {
      return { status: "missing" };
    }
    return { status: "unusable", error: profileUnavailableError(error) };
  }

  const problem = describeProfileProblem(output.stdout);
  if (problem !== null) {
    return { status: "unusable", error: profileDescriptionError(problem) };
  }
  return { status: "usable" };
}

function profileUnavailableError(error: unknown): Error {
  return new Error(
    `The official nono OpenCode profile "${OPENCODE_PACK}" is unavailable: ` +
      `${describeCommandFailure(error)}. Install or repair the official pack with ` +
      `"nono pull ${OPENCODE_PACK}" and retry.`,
  );
}

function profileDescriptionError(problem: string): Error {
  return new Error(
    `nono returned an unusable description of the official OpenCode profile ` +
      `"${OPENCODE_PACK}": ${problem}. Install or repair the official pack with ` +
      `"nono pull ${OPENCODE_PACK}" and retry.`,
  );
}

function isMissingPackMessage(stderr: unknown): boolean {
  return (
    typeof stderr === "string" &&
    /profile not found/i.test(stderr) &&
    stderr.includes(OPENCODE_PACK)
  );
}

function pullOpenCodePackOnce(
  executable: string,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<void> {
  packPull ??= runPackPull(executable, signal, deadline).finally(() => {
    packPull = undefined;
  });
  return awaitPull(packPull, signal);
}

async function runPackPull(
  executable: string,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<void> {
  signal?.throwIfAborted();
  const timeout = remainingTimeout(PACK_PULL_TIMEOUT_MS, deadline);
  try {
    await runNono(executable, ["pull", OPENCODE_PACK], signal, timeout);
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    throw new Error(
      `The automatic pull of the official OpenCode pack "${OPENCODE_PACK}" failed: ` +
        `${describeCommandFailure(error)}. Check the registry connection and install or repair ` +
        `the pack manually with "nono pull ${OPENCODE_PACK}", then retry.`,
    );
  }
}

function awaitPull(pull: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) {
    return pull;
  }
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener("abort", onAbort, { once: true });
    void pull.then(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function createAbortError(): Error {
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

function remainingTimeout(maximum: number, deadline: number): number {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw new Error(
      "The nono prerequisite check exceeded Paseo's 30-second hook budget. Retry the opening.",
    );
  }
  return Math.min(maximum, remaining);
}

function runNono(
  executable: string,
  args: readonly string[],
  signal: AbortSignal | undefined,
  timeout: number,
): Promise<NonoOutput> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      [...args],
      {
        encoding: "utf8",
        timeout,
        maxBuffer: HOST_COMMAND_OUTPUT_LIMIT_BYTES,
        signal,
      },
      (error, stdout, stderr) => {
        if (error) {
          if (typeof (error as Error & { stderr?: unknown }).stderr !== "string") {
            (error as Error & { stderr?: string }).stderr = stderr;
          }
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

function describeProfileProblem(stdout: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    return "the output is not JSON";
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "the output is not a JSON object";
  }

  const profile = value as Record<string, unknown>;
  if (typeof profile.name !== "string" || profile.name.trim() === "") {
    return "the profile name is missing";
  }
  for (const section of ["filesystem", "network", "workdir"] as const) {
    const resolved = profile[section];
    if (typeof resolved !== "object" || resolved === null || Array.isArray(resolved)) {
      return `the resolved ${section} section is missing`;
    }
  }
  return null;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function describeCommandFailure(error: unknown): string {
  if (error instanceof Error) {
    const stderr = (error as Error & { stderr?: unknown }).stderr;
    if (typeof stderr === "string" && stderr.trim() !== "") {
      return truncate(stderr.trim());
    }
    return truncate(error.message);
  }
  return truncate(String(error));
}

function truncate(message: string): string {
  return message.length > 500 ? `${message.slice(0, 500)}...` : message;
}
