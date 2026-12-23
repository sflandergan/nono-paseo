import { isJsonObject } from "../json-object.ts";
import type { DockerDaemonAnswer } from "./docker-daemon-client.ts";

/**
 * Describes a Docker daemon answer that was not the one an operation expected.
 */

/**
 * Returns an error whose message names the operation and either the daemon's HTTP status and
 * `message`, or why the daemon was unreachable.
 */
export function daemonFailure(operation: string, answer: DockerDaemonAnswer): Error {
  if (!answer.reachable) {
    return new Error(`${operation} failed: Docker daemon unreachable (${answer.reason})`);
  }
  const message =
    isJsonObject(answer.json) && typeof answer.json["message"] === "string"
      ? `: ${answer.json["message"]}`
      : "";
  return new Error(`${operation} failed with status ${answer.status}${message}`);
}
