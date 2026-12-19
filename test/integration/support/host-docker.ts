import { execFile } from "node:child_process";
import { promisify } from "node:util";

// Host-daemon Docker queries integration scenarios use to observe objects sandboxed agents create.

const execFileAsync = promisify(execFile);

/** Runs the host's `docker` against the host daemon and returns its output. */
export async function hostDocker(args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("docker", [...args]);
  return stdout;
}

/**
 * Runs the host's `docker` and returns its combined output, including when docker exits non-zero
 * (its message is then on stderr). For failure diagnostics, where the interesting output — a
 * container's logs, say — may be on either stream and the command may fail.
 */
export async function hostDockerOutput(args: readonly string[]): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync("docker", [...args]);
    return `${stdout}${stderr}`;
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message?: string };
    const output = `${failed.stdout ?? ""}${failed.stderr ?? ""}`.trim();
    return output === "" ? (failed.message ?? "docker failed") : output;
  }
}

/** True when the host daemon knows the object; `kind` is `container`, `network`, `volume`, or `image`. */
export async function hostDockerHas(kind: string, name: string): Promise<boolean> {
  try {
    await execFileAsync("docker", [kind, "inspect", name]);
    return true;
  } catch {
    return false;
  }
}

/** True when the host daemon has the container and it is running. */
export async function hostDockerContainerRunning(name: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("docker", [
      "container",
      "inspect",
      "--format",
      "{{.State.Running}}",
      name,
    ]);
    return stdout.trim() === "true";
  } catch {
    return false;
  }
}
