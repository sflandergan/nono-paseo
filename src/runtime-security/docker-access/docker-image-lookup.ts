import { isJsonObject } from "../json-object.ts";
import type { DockerDaemonClient } from "./docker-daemon-client.ts";
import { daemonFailure } from "./docker-daemon-failure.ts";
import { parseDockerImageId, type DockerImageId } from "./docker-image-id.ts";
import { parseDockerImageName, type DockerImageName } from "./docker-image-name.ts";

/**
 * Asks the Docker daemon which image an image name points to and reads the daemon's image list
 * into names and image IDs.
 */

/**
 * Returns the image ID the daemon currently holds for `name`, or `null` when the daemon has no
 * such image. Throws when the daemon answers with another status or without a valid image ID.
 */
export async function lookUpDockerImageId(
  daemon: DockerDaemonClient,
  name: DockerImageName,
): Promise<DockerImageId | null> {
  const answer = await daemon.requestJson("GET", `/images/${name}/json`);
  if (answer.reachable && answer.status === 404) return null;
  const id =
    answer.reachable && answer.status === 200 && isJsonObject(answer.json)
      ? parseDockerImageId(answer.json["Id"])
      : null;
  if (id === null) throw daemonFailure(`looking up Docker image ${name}`, answer);
  return id;
}

/**
 * Returns the image ID for every image name in the daemon's image list, and throws when the
 * daemon's answer is not a list.
 */
export async function lookUpDockerImageIds(
  daemon: DockerDaemonClient,
): Promise<ReadonlyMap<DockerImageName, DockerImageId>> {
  const answer = await daemon.requestJson("GET", "/images/json");
  const images =
    answer.reachable && answer.status === 200 ? readDockerImageList(answer.json) : null;
  if (images === null) throw daemonFailure("listing Docker images", answer);
  return images;
}

/**
 * Reads an image list answer into image IDs by full image name. Returns `null` when the answer is
 * not a list, and skips rows and tags it cannot parse, such as `<none>:<none>`.
 */
export function readDockerImageList(
  json: unknown,
): ReadonlyMap<DockerImageName, DockerImageId> | null {
  if (!Array.isArray(json)) return null;
  const images = new Map<DockerImageName, DockerImageId>();
  for (const row of json) {
    if (!isJsonObject(row)) continue;
    const id = parseDockerImageId(row["Id"]);
    const tags = row["RepoTags"];
    if (id === null || !Array.isArray(tags)) continue;
    for (const tag of tags) {
      const name = parseDockerImageName(tag);
      if (name !== null) images.set(name, id);
    }
  }
  return images;
}
