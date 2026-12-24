import type { FilePath } from "./file-path.ts";
import { runNono, type NonoOutput } from "./nono-command.ts";
import { OPENCODE_PACK } from "./opencode-profile.ts";

/** Makes nono's official OpenCode pack available: checks it, and pulls it once when missing. */

export interface EnsureOpenCodePackOptions {
  /** Aborts the check or pull when Paseo cancels the opening. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

const PROFILE_CHECK_TIMEOUT_MS = 20_000;
const PACK_PULL_TIMEOUT_MS = 20_000;

/**
 * Inspects the installed pack with `nono profile show`. A missing pack is pulled once, shared by
 * concurrent openings, and inspected again; an installed pack is never updated. Rejects with a
 * corrective action when the pack is not usable afterwards, and stops at the deadline or abort.
 */
export async function ensureOpenCodePack(
  nonoExecutable: FilePath,
  { signal, deadline }: EnsureOpenCodePackOptions,
): Promise<void> {
  const beforePull = await inspectOpenCodeProfile(nonoExecutable, signal, deadline);
  if (beforePull.status === "usable") {
    return;
  }
  if (beforePull.status === "unusable") {
    throw beforePull.error;
  }

  await pullOpenCodePackOnce(nonoExecutable, signal, deadline);
  const afterPull = await inspectOpenCodeProfile(nonoExecutable, signal, deadline);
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

type ProfileInspection =
  | { readonly status: "usable" }
  | { readonly status: "missing" }
  | { readonly status: "unusable"; readonly error: Error };

/** One pull in progress, shared by concurrent openings of a supported provider. */
let packPull: Promise<void> | undefined;

async function inspectOpenCodeProfile(
  executable: FilePath,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<ProfileInspection> {
  const timeout = remainingTimeout(PROFILE_CHECK_TIMEOUT_MS, deadline);
  let output: NonoOutput;
  try {
    output = await runNono(executable, ["profile", "show", OPENCODE_PACK, "--json"], {
      signal,
      timeout,
    });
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
  executable: FilePath,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<void> {
  packPull ??= runPackPull(executable, signal, deadline).finally(() => {
    packPull = undefined;
  });
  return awaitPull(packPull, signal);
}

async function runPackPull(
  executable: FilePath,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<void> {
  signal?.throwIfAborted();
  const timeout = remainingTimeout(PACK_PULL_TIMEOUT_MS, deadline);
  try {
    await runNono(executable, ["pull", OPENCODE_PACK], { signal, timeout });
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
