import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { StartedTestContainer } from "testcontainers";
import { PROCESS_TIMEOUT_MS } from "./opencode-server-processes.ts";

export interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

const READ_FILE_SCRIPT =
  "import { readFileSync } from 'node:fs'; process.stdout.write(readFileSync(process.argv[1]).toString('base64'));";
const WRITE_FILE_SCRIPT =
  "import { writeFileSync } from 'node:fs'; writeFileSync(process.argv[1], process.argv[2]);";
const EXISTS_SCRIPT =
  "import { existsSync } from 'node:fs'; process.stdout.write(existsSync(process.argv[1]) ? '1' : '0');";
const MODEL_SERVER_PID_FILE = "/work/model-logs/model-server.pid";

/**
 * The unprivileged container user trusted commands run as. Linux lets a process read another
 * same-uid process's `/proc` entries only when their groups also match, so this must be the
 * daemon's exact `user:group` (the daemon carries the mounted Docker socket's group).
 */
let trustedUser = "paseo";

/** Sets the user trusted commands run as; `startContainer` supplies the daemon's. */
export function setTrustedContainerUser(user: string): void {
  trustedUser = user;
}

/**
 * Runs a command in the disposable container as the unprivileged fixture user.
 *
 * Tests must inspect and modify container state through this trusted driver rather than the
 * sandboxed agent, so denials can be attributed to nono instead of test harness ownership.
 */
export async function execInContainer(
  container: StartedTestContainer,
  command: readonly string[],
  options: { readonly env?: Record<string, string> } = {},
): Promise<CommandResult> {
  return container.exec([...command], { user: trustedUser, ...options });
}

export async function readContainerFile(
  container: StartedTestContainer,
  path: string,
): Promise<Buffer> {
  const result = await execInContainer(container, [
    "node",
    "--input-type=module",
    "-e",
    READ_FILE_SCRIPT,
    path,
  ]);
  if (result.exitCode !== 0) {
    throw new Error(`could not read ${path}: ${result.stderr}`);
  }
  return Buffer.from(result.stdout, "base64");
}

export async function writeContainerFile(
  container: StartedTestContainer,
  path: string,
  content: string,
): Promise<void> {
  const result = await execInContainer(container, [
    "node",
    "--input-type=module",
    "-e",
    WRITE_FILE_SCRIPT,
    path,
    content,
  ]);
  if (result.exitCode !== 0) {
    throw new Error(`could not write ${path}: ${result.stderr}`);
  }
}

export async function containerPathExists(
  container: StartedTestContainer,
  path: string,
): Promise<boolean> {
  const result = await execInContainer(container, [
    "node",
    "--input-type=module",
    "-e",
    EXISTS_SCRIPT,
    path,
  ]);
  if (result.exitCode !== 0) {
    throw new Error(`could not inspect ${path}: ${result.stderr}`);
  }
  return result.stdout === "1";
}

export async function removeContainerPath(
  container: StartedTestContainer,
  path: string,
): Promise<void> {
  const result = await execInContainer(container, ["rm", "-f", "--", path]);
  if (result.exitCode !== 0) {
    throw new Error(`could not remove ${path}: ${result.stderr}`);
  }
}

export async function removeContainerPathQuietly(
  container: StartedTestContainer,
  path: string,
): Promise<void> {
  await removeContainerPath(container, path).catch(() => undefined);
}

export async function removeContainerPathsQuietly(
  container: StartedTestContainer,
  paths: readonly string[],
): Promise<void> {
  for (const path of paths) {
    await removeContainerPathQuietly(container, path);
  }
}

export async function stopModelServer(container: StartedTestContainer): Promise<void> {
  const command =
    `pid=$(cat ${MODEL_SERVER_PID_FILE} 2>/dev/null || true); ` +
    'if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi';
  const result = await execInContainer(container, ["bash", "-c", command]);
  if (result.exitCode !== 0) {
    throw new Error(`could not stop the model server: ${result.stderr}`);
  }
  await waitFor(
    "the fixture model server to exit",
    async () => {
      const processes = await execInContainer(container, ["ps", "-eo", "args"]);
      return !processes.stdout.includes("model-server.mjs");
    },
    PROCESS_TIMEOUT_MS,
  );
}

export async function stopModelServerQuietly(container: StartedTestContainer): Promise<void> {
  await stopModelServer(container).catch(() => undefined);
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function waitFor(
  label: string,
  predicate: () => Promise<boolean>,
  timeoutMs = PROCESS_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(`timed out waiting for ${label}${lastError ? `: ${String(lastError)}` : ""}`);
}

export function sha256(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

export async function runQuietly(
  container: StartedTestContainer,
  command: readonly string[],
): Promise<string> {
  try {
    const result = await execInContainer(container, command);
    return `${result.stdout}\n${result.stderr}`.trim();
  } catch (error) {
    return `unavailable: ${String(error)}`;
  }
}
