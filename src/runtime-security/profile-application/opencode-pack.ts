import type { FilePath } from "./file-path.ts";
import { runNono, type NonoOutput } from "./nono-command.ts";
import { OPENCODE_PACK } from "./opencode-profile.ts";

/** Checks that nono's official OpenCode pack is installed before a launch. */

export interface CheckOpenCodePackOptions {
  /** Aborts the check when Paseo cancels the opening. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

const PROFILE_CHECK_TIMEOUT_MS = 20_000;

/**
 * Inspects the installed official OpenCode pack once with `nono profile show`. Resolves when its
 * profile is usable; a missing official OpenCode pack rejects with the manual pull command, and an
 * installed but unusable or unreadable one rejects with a corrective action. Stops at the deadline
 * or abort.
 */
export async function checkOpenCodePack(
  nonoExecutable: FilePath,
  { signal, deadline }: CheckOpenCodePackOptions,
): Promise<void> {
  const timeout = remainingTimeout(PROFILE_CHECK_TIMEOUT_MS, deadline);
  let output: NonoOutput;
  try {
    output = await runNono(nonoExecutable, ["profile", "show", OPENCODE_PACK, "--json"], {
      signal,
      timeout,
    });
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    if (isMissingPackMessage((error as Error & { stderr?: unknown }).stderr)) {
      throw missingPackError();
    }
    throw profileUnavailableError(error);
  }

  const problem = describeProfileProblem(output.stdout);
  if (problem !== null) {
    throw profileDescriptionError(problem);
  }
}

function missingPackError(): Error {
  return new Error(
    `The official OpenCode pack "${OPENCODE_PACK}" is not installed. Run ` +
      `"nono pull ${OPENCODE_PACK}" on the Paseo daemon's host as the user that runs the daemon, ` +
      `then open the agent again. The pull can run pack hooks and change your OpenCode ` +
      `configuration.`,
  );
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

function remainingTimeout(maximum: number, deadline: number): number {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw new Error(
      "The nono prerequisite check exceeded Paseo's 30-second hook budget. Retry the opening.",
    );
  }
  return Math.min(maximum, remaining);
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
