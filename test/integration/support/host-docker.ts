import { execFile } from "node:child_process";
import { promisify } from "node:util";

// Host-daemon Docker queries integration scenarios use to observe objects sandboxed agents create.

const execFileAsync = promisify(execFile);

/** Runs the host's `docker` against the host daemon and returns its output. */
export async function hostDocker(args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("docker", [...args]);
  return stdout;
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
