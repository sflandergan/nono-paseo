import { isJsonObject } from "../json-object.ts";
import { isOk } from "./docker-daemon-answer.ts";
import type { DockerDaemonClient } from "./docker-daemon-client.ts";

/** Asks the daemon whether it confines containers with SELinux. */

/** `null` when `GET /info` cannot be read or lists no security options. */
export async function daemonUsesSelinux(daemon: DockerDaemonClient): Promise<boolean | null> {
  const answer = await daemon.requestJson("GET", "/info");
  if (!isOk(answer) || !isJsonObject(answer.json)) return null;
  const options = answer.json["SecurityOptions"];
  if (!Array.isArray(options) || !options.every((option) => typeof option === "string")) {
    return null;
  }
  return options.some((option) => option.split(",").includes("name=selinux"));
}
