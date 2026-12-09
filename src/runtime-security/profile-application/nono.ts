import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import type { DirectoryPath } from "./directory-path.ts";

const OPENCODE_PACK = "nolabs-ai/opencode";
const NONO_EXECUTABLE = "nono";
const PROFILE_CHECK_TIMEOUT_MS = 20_000;
const PROFILE_OUTPUT_LIMIT_BYTES = 1024 * 1024;

/** The validated directories that bound a nono launch. */
export interface BuildNonoLaunchCommandInput {
  /** The workspace directory that receives recursive read and write access. */
  readonly scope: DirectoryPath;
  /** Paseo's generated OpenCode runtime directory, which receives read access only. */
  readonly generatedOpenCodeRuntimeDirectory: DirectoryPath;
}

/** Inputs for building a nono launch command. */
export interface BuildNonoLaunchCommandOptions {
  /** Aborts the prerequisite check when Paseo cancels the opening. */
  readonly signal?: AbortSignal;
}

/**
 * Builds the executable and launch arguments that run an OpenCode harness under nono.
 *
 * The nono executable is discovered on the daemon `PATH` and canonicalized. The installed
 * `nolabs-ai/opencode` profile is inspected with `nono profile show`; a missing executable, a
 * failed check, or an unusable profile description refuses the launch with a corrective action.
 * The returned argument array passes the workspace scope and generated OpenCode runtime directory
 * explicitly, each as one literal argument, and remains bounded by the Paseo hook budget.
 */
export async function buildNonoLaunchCommand(
  input: BuildNonoLaunchCommandInput,
  options: BuildNonoLaunchCommandOptions = {},
): Promise<PluginLaunchWrap> {
  const executable = await findNonoExecutable();
  await assertOpenCodeProfileUsable(executable, options.signal);
  return buildNonoArguments(executable, input);
}

function buildNonoArguments(
  executable: string,
  { scope, generatedOpenCodeRuntimeDirectory }: BuildNonoLaunchCommandInput,
): PluginLaunchWrap {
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
    generatedOpenCodeRuntimeDirectory,
    "--",
  ];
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

async function assertOpenCodeProfileUsable(
  executable: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  let stdout: string;
  try {
    stdout = await runNono(executable, ["profile", "show", OPENCODE_PACK, "--json"], signal);
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    throw new Error(
      `The official nono OpenCode profile "${OPENCODE_PACK}" is unavailable: ` +
        `${describeCommandFailure(error)}. Install or repair the official pack with ` +
        `"nono pull ${OPENCODE_PACK}" and retry.`,
    );
  }

  const problem = describeProfileProblem(stdout);
  if (problem !== null) {
    throw new Error(
      `nono returned an unusable description of the official OpenCode profile ` +
        `"${OPENCODE_PACK}": ${problem}. Install or repair the official pack with ` +
        `"nono pull ${OPENCODE_PACK}" and retry.`,
    );
  }
}

function runNono(
  executable: string,
  args: readonly string[],
  signal: AbortSignal | undefined,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      [...args],
      {
        encoding: "utf8",
        timeout: PROFILE_CHECK_TIMEOUT_MS,
        maxBuffer: PROFILE_OUTPUT_LIMIT_BYTES,
        signal,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout);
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
