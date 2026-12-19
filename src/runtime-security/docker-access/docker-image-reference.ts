/**
 * The Docker image reference value object: a reference as the daemon reports or accepts it.
 */

declare const dockerImageReferenceBrand: unique symbol;

/**
 * A Docker image reference the daemon reports or accepts.
 *
 * Only `parseDockerImageReference` creates it, from an inspected container or the pinned Docker
 * builder image. Exact Docker reference grammar is not enforced: the daemon is the authority, and
 * the reference is only compared and forwarded.
 */
export type DockerImageReference = string & {
  readonly [dockerImageReferenceBrand]: "DockerImageReference";
};

const WHITESPACE_OR_CONTROL_CHARACTER = /[\s\u0000-\u001f\u007f-\u009f]/u;

/** Returns a non-empty image reference without whitespace or control characters, or `null`. */
export function parseDockerImageReference(value: unknown): DockerImageReference | null {
  return typeof value === "string" && value !== "" && !WHITESPACE_OR_CONTROL_CHARACTER.test(value)
    ? (value as DockerImageReference)
    : null;
}
