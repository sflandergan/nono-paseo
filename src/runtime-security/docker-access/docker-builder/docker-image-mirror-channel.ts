import type { Writable } from "node:stream";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { DockerImageId } from "../docker-image-id.ts";
import { parseDockerImageName, type DockerImageName } from "../docker-image-name.ts";
import type { ContainerId } from "../docker-object-id.ts";
import { openDockerBuilderExec, type DockerBuilderExec } from "./docker-builder-exec.ts";
import { copyNameOf, openMirrorChannel } from "./docker-image-mirror-scripts.ts";

/**
 * The Docker image mirror channel: the exec over which a Docker image mirror asks the plugin for
 * images. The mirror sends `<request number> <image name>` and the plugin answers
 * `<request number> ready <copy name>` or `<request number> not found`.
 */

/** An open Docker image mirror channel. */
export interface DockerImageMirrorChannel {
  isOpen(): boolean;
  close(): void;
}

/** One request from the Docker image mirror, with its image name when the name is valid. */
export interface DockerImageRequest {
  readonly number: string;
  readonly name: DockerImageName | null;
}

/** Returns the image's ID once the mirror can serve it, or `null`. Never rejects. */
export type DockerImageProvider = (name: DockerImageName) => Promise<DockerImageId | null>;

const CHANNEL_OPENING_TIMEOUT_MS = 5_000;
/** How many image requests of one channel are handled at the same time. */
const MAX_CONCURRENT_REQUESTS = 64;
const IMAGE_REQUEST_PATTERN = /^(\d{1,10}) (\S+)$/;

/**
 * Opens the Docker image mirror channel and answers its image requests until it closes. Rejects
 * with the reason when the mirror does not open the channel within 5 seconds.
 */
export async function openDockerImageMirrorChannel(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  provideImage: DockerImageProvider,
): Promise<DockerImageMirrorChannel> {
  const exec = await openChannelExec(daemon, containerId);
  let open = true;
  const ended = (): void => {
    open = false;
    exec.close();
  };
  // Why the channel ends does not matter: the next build opens a new one.
  answerDockerImageRequests(exec, provideImage).then(ended, ended);
  return { isOpen: () => open, close: ended };
}

/** Parses one request line; `null` when the line is not `<1 to 10 digits> <text>`. */
export function parseDockerImageRequest(line: string): DockerImageRequest | null {
  const matched = IMAGE_REQUEST_PATTERN.exec(line);
  const number = matched?.[1];
  const text = matched?.[2];
  if (number === undefined || text === undefined) return null;
  return { number, name: parseDockerImageName(text) };
}

async function openChannelExec(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
): Promise<DockerBuilderExec> {
  const opening = new AbortController();
  const timer = setTimeout(
    () => opening.abort(new Error(`no answer within ${CHANNEL_OPENING_TIMEOUT_MS} ms`)),
    CHANNEL_OPENING_TIMEOUT_MS,
  );
  try {
    const exec = await openDockerBuilderExec(
      daemon,
      containerId,
      openMirrorChannel(),
      opening.signal,
    );
    try {
      if ((await exec.nextLine()) === "open") return exec;
    } catch (error) {
      exec.close();
      throw error;
    }
    exec.close();
    throw new Error("the Docker image mirror sent an unexpected answer");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Answers each request independently, so a slow copy never delays another answer. A malformed line
 * is ignored, and an invalid image name is answered `not found` without asking the provider. At most
 * 64 requests run at once, and no line is read while the input is full, so a Docker builder that
 * never reads its answers cannot make the plugin hold unlimited requests or answers.
 */
async function answerDockerImageRequests(
  exec: DockerBuilderExec,
  provideImage: DockerImageProvider,
): Promise<void> {
  const wait: RequestLoopWait = { wake: null };
  let inProgress = 0;
  const isClosed = (): boolean => exec.input.destroyed;
  for (;;) {
    while (!isClosed() && (inProgress >= MAX_CONCURRENT_REQUESTS || exec.input.writableNeedDrain)) {
      await waitUntilRequestLoopResumes(exec.input, wait);
    }
    if (isClosed()) return;
    const line = await exec.lines.next();
    if (line.done === true || isClosed()) return;
    const request = parseDockerImageRequest(line.value);
    if (request === null) continue;
    inProgress += 1;
    const provided = request.name === null ? Promise.resolve(null) : provideImage(request.name);
    void provided.then((id) => {
      const answer = id === null ? "not found" : `ready ${copyNameOf(id)}`;
      if (!isClosed() && exec.input.writable) {
        exec.input.write(`${request.number} ${answer}\n`);
      }
      inProgress -= 1;
      wait.wake?.();
    });
  }
}

/** A pending wait of the request loop, which a finished answer can wake. */
interface RequestLoopWait {
  wake: (() => void) | null;
}

/** Waits until the channel input drains or closes, or a request answer frees a place. */
function waitUntilRequestLoopResumes(input: Writable, wait: RequestLoopWait): Promise<void> {
  return new Promise((resolve) => {
    let waiting = true;
    const finish = (): void => {
      if (!waiting) return;
      waiting = false;
      wait.wake = null;
      input.off("drain", finish);
      input.off("close", finish);
      resolve();
    };
    wait.wake = finish;
    input.on("drain", finish);
    input.on("close", finish);
  });
}
