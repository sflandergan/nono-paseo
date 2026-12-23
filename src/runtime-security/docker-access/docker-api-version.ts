/**
 * Parses, compares, and bounds Docker API versions used by the Docker request policy and daemon
 * client.
 */

declare const dockerApiVersionBrand: unique symbol;

/**
 * A Docker API version in `major.minor` form.
 *
 * Created only by `parseDockerApiVersion`. Requests ask for one in their path and the daemon
 * advertises one in its `Api-Version` header; the proxy compares and forwards only parsed values.
 */
export type DockerApiVersion = string & { readonly [dockerApiVersionBrand]: "DockerApiVersion" };

const DOCKER_API_VERSION_PATTERN = /^\d+\.\d+$/;

const reviewedDockerApiVersion = parseDockerApiVersion("1.56");
if (reviewedDockerApiVersion === null) {
  throw new Error("The reviewed Docker API version must have the major.minor form.");
}

/**
 * The highest Docker API version the request policy has been reviewed against. Field names and
 * route rules match this version's API reference; newer versions may add fields or routes the
 * policy has never seen, so requests that ask for them are refused.
 */
export const REVIEWED_DOCKER_API_VERSION: DockerApiVersion = reviewedDockerApiVersion;

const volumeSubpathApiVersion = parseDockerApiVersion("1.45");
if (volumeSubpathApiVersion === null) {
  throw new Error("The volume subpath Docker API version must have the major.minor form.");
}

/** The oldest Docker API version with volume subpaths (Docker 26). */
export const VOLUME_SUBPATH_API_VERSION: DockerApiVersion = volumeSubpathApiVersion;

/** Returns a `major.minor` Docker API version, or `null` for anything else. */
export function parseDockerApiVersion(value: unknown): DockerApiVersion | null {
  return typeof value === "string" && DOCKER_API_VERSION_PATTERN.test(value)
    ? (value as DockerApiVersion)
    : null;
}

/**
 * Compares two Docker API versions numerically by major and minor number.
 *
 * Returns a negative number when `left` is older, zero when they are equal, and a positive number
 * when `left` is newer.
 */
export function compareDockerApiVersions(left: DockerApiVersion, right: DockerApiVersion): number {
  const [leftMajor = 0, leftMinor = 0] = left.split(".").map(Number);
  const [rightMajor = 0, rightMinor = 0] = right.split(".").map(Number);
  return leftMajor === rightMajor ? leftMinor - rightMinor : leftMajor - rightMajor;
}

/** Returns the older of two Docker API versions; the first when they are equal. */
export function olderDockerApiVersion(
  left: DockerApiVersion,
  right: DockerApiVersion,
): DockerApiVersion {
  return compareDockerApiVersions(left, right) <= 0 ? left : right;
}
