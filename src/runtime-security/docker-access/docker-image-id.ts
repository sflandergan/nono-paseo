/**
 * The Docker image ID value object.
 */

declare const dockerImageIdBrand: unique symbol;

/**
 * An image's full Docker image ID: `sha256:` followed by 64 lower-case hex digits.
 *
 * Only `parseDockerImageId` creates it, from an image inspect answer or a daemon image list.
 */
export type DockerImageId = string & { readonly [dockerImageIdBrand]: "DockerImageId" };

const DOCKER_IMAGE_ID_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** Returns an image ID of `sha256:` and 64 lower-case hex digits, or `null` for anything else. */
export function parseDockerImageId(value: unknown): DockerImageId | null {
  return typeof value === "string" && DOCKER_IMAGE_ID_PATTERN.test(value)
    ? (value as DockerImageId)
    : null;
}
