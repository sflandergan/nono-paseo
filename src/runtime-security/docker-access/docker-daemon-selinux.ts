import { isJsonObject } from "../json-object.ts";
import type { DockerDaemonClient } from "./docker-daemon-client.ts";

/** Asks the daemon whether it confines containers with SELinux. */

/** `null` when `GET /info` cannot be read or lists no security options. */
export async function readDaemonSelinux(daemon: DockerDaemonClient): Promise<boolean | null> {
  const answer = await daemon.requestJson("GET", "/info");
  if (!answer.reachable || answer.status !== 200 || !isJsonObject(answer.json)) return null;
  const options = answer.json["SecurityOptions"];
  if (!Array.isArray(options) || !options.every((option) => typeof option === "string")) {
    return null;
  }
  return options.some((option) => option.split(",").includes("name=selinux"));
}
