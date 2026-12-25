import type { Duplex, Writable } from "node:stream";
import { describeError } from "../../error-description.ts";
import { isJsonObject } from "../../json-object.ts";
import { isCreated } from "../docker-daemon-answer.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import { daemonFailure } from "../docker-daemon-failure.ts";
import { parseExecId, type ContainerId, type ExecId } from "../docker-object-id.ts";
import { readDockerRawStream } from "../docker-raw-stream.ts";
import { createLineSplitter } from "../text-lines.ts";
import type { DockerBuilderCommand } from "./docker-image-mirror-scripts.ts";

/**
 * Runs the plugin's own commands in a Docker builder container, directly on the daemon and as the
 * container's default user. They are not exec connections of the agent, so they never count as
 * Docker builder activity.
 */

/** One running command. Its output comes from a container the agent controls: treat it as untrusted. */
export interface DockerBuilderExec {
  /** The command's stdin; ending it lets the command see the end of its input. */
  readonly input: Writable;
  /** The lines of the command's stdout. */
  readonly lines: AsyncIterator<string>;
  /** Returns the next line; rejects with the command's error output when there is none. */
  nextLine(): Promise<string>;
  /** Ends the connection, which also ends the command's stdin. */
  close(): void;
}

const MAX_OUTPUT_LINE_LENGTH = 1_024;
const MAX_ERROR_OUTPUT_LENGTH = 1_024;

/** Starts the command. An abort of `signal` ends it, also after it started. */
export async function openDockerBuilderExec(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  command: DockerBuilderCommand,
  signal: AbortSignal,
): Promise<DockerBuilderExec> {
  const execId = await untilAborted(createExec(daemon, containerId, command), signal);
  const socket = await startExec(daemon, execId, signal);
  // A connection error also ends `lines`, where the caller sees it; unhandled it would be thrown.
  socket.on("error", () => {});
  let errorOutput = "";
  const lines = stdoutLines(socket, (text) => {
    errorOutput = (errorOutput + text).slice(0, MAX_ERROR_OUTPUT_LENGTH);
  });
  return {
    input: socket,
    lines,
    async nextLine() {
      const reason = await lines.next().then(
        (next) => {
          if (next.done !== true) return next;
          return signal.aborted ? describeError(signal.reason) : "it ended without an answer";
        },
        (error: unknown) => describeError(signal.aborted ? signal.reason : error),
      );
      if (typeof reason !== "string") return reason.value;
      throw new Error(errorOutput.trim() === "" ? reason : errorOutput.trim());
    },
    close: () => socket.destroy(),
  };
}

/**
 * Runs a command that needs no input and returns its result. The mirror's scripts print their result
 * as one line, such as `configured`, `restart`, or `removed`.
 */
export async function runInDockerBuilder(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  command: DockerBuilderCommand,
  signal: AbortSignal,
): Promise<string> {
  const exec = await openDockerBuilderExec(daemon, containerId, command, signal);
  try {
    exec.input.end();
    return await exec.nextLine();
  } finally {
    exec.close();
  }
}

async function createExec(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  command: DockerBuilderCommand,
): Promise<ExecId> {
  const body = { AttachStdin: true, AttachStdout: true, AttachStderr: true, Cmd: command };
  const answer = await daemon.requestJson(
    "POST",
    `/containers/${containerId}/exec`,
    JSON.stringify(body),
  );
  const id = isCreated(answer) && isJsonObject(answer.json) ? parseExecId(answer.json["Id"]) : null;
  if (id === null) throw daemonFailure("creating an exec in the Docker builder", answer);
  return id;
}

function startExec(
  daemon: DockerDaemonClient,
  execId: ExecId,
  signal: AbortSignal,
): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ Detach: false, Tty: false });
    const request = daemon.forward({
      method: "POST",
      path: `/exec/${execId}/start`,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body, "utf8"),
        Connection: "Upgrade",
        Upgrade: "tcp",
      },
    });
    let connection: Duplex | null = null;
    const abort = (): void => {
      (connection ?? request).destroy();
      reject(signal.reason);
    };
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    request.on("error", (error) => {
      signal.removeEventListener("abort", abort);
      reject(error);
    });
    request.on("response", (response) => {
      signal.removeEventListener("abort", abort);
      response.resume();
      reject(
        new Error(
          `starting an exec in the Docker builder failed with status ${response.statusCode}`,
        ),
      );
    });
    request.on("upgrade", (_response, socket: Duplex, head: Buffer) => {
      connection = socket;
      socket.once("close", () => signal.removeEventListener("abort", abort));
      if (head.length > 0) socket.unshift(head);
      resolve(socket);
    });
    request.end(body);
  });
}

async function* stdoutLines(
  socket: Duplex,
  onErrorOutput: (text: string) => void,
): AsyncGenerator<string, void> {
  const splitter = createLineSplitter(MAX_OUTPUT_LINE_LENGTH);
  for await (const { stream, bytes } of readDockerRawStream(socket)) {
    if (stream === "stdout") yield* splitter.push(bytes);
    else onErrorOutput(bytes.toString("utf8"));
  }
}

/** The promise's result, or a rejection with the abort reason when the signal aborts first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
