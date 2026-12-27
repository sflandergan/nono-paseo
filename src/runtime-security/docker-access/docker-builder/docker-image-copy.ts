import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { DockerImageId } from "../docker-image-id.ts";
import type { ContainerId } from "../docker-object-id.ts";
import { openDockerBuilderExec } from "./docker-builder-exec.ts";
import { storeImageCopy } from "./docker-image-mirror-scripts.ts";

/**
 * Copies an image from the daemon into a Docker builder, where its Docker image mirror serves it.
 */

/**
 * Resolves once the Docker builder has a complete copy of the image; an existing copy is kept and
 * nothing is exported. Rejects with the reason when copying fails or `signal` aborts it, which leaves
 * no copy behind.
 */
export async function copyDockerImage(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  id: DockerImageId,
  signal: AbortSignal,
): Promise<void> {
  const exec = await openDockerBuilderExec(daemon, containerId, storeImageCopy(id), signal);
  try {
    if ((await exec.nextLine()) === "stored") return;
    // Exporting by ID, not by name, so the copy is this image even if the name moves meanwhile.
    const archive = await exportDockerImage(daemon, id, signal);
    // A failed write means the command ended early; its error output says why.
    const sent = pipeline(archive, exec.input, { signal }).then(
      () => null,
      (error: unknown) => error,
    );
    const result = await exec.nextLine();
    const failure = await sent;
    if (failure !== null) throw failure;
    if (result !== "stored") throw new Error("the Docker builder did not store the image");
  } finally {
    exec.close();
  }
}

/** Starts the daemon's export of the image and returns the archive as a stream. */
function exportDockerImage(
  daemon: DockerDaemonClient,
  id: DockerImageId,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const query = new URLSearchParams({ names: id });
    const request = daemon.forward({
      method: "GET",
      path: `/images/get?${query.toString()}`,
      headers: {},
    });
    const abort = (): void => {
      request.destroy(signal.reason);
    };
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    request.once("close", () => signal.removeEventListener("abort", abort));
    request.on("error", reject);
    request.on("response", (response) => {
      if (response.statusCode === 200) return resolve(response);
      response.resume();
      reject(new Error(`exporting the image failed with status ${response.statusCode}`));
    });
    request.end();
  });
}
