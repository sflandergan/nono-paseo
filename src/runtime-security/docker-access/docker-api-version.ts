/**
 * The highest Docker API version the request policy has been reviewed against. Field names and
 * route rules match this version's API reference; newer versions may add fields or routes the
 * policy has never seen, so requests that ask for them are refused.
 */
export const REVIEWED_DOCKER_API_VERSION = "1.56";

/** True for a `major.minor` version such as a daemon's `Api-Version` header. */
export function isApiVersion(value: string): boolean {
  return /^\d+\.\d+$/.test(value);
}

/** Compares two `major.minor` Docker API versions numerically (negative when `left` is older). */
export function compareApiVersions(left: string, right: string): number {
  const [leftMajor = 0, leftMinor = 0] = left.split(".").map(Number);
  const [rightMajor = 0, rightMinor = 0] = right.split(".").map(Number);
  return leftMajor === rightMajor ? leftMinor - rightMinor : leftMajor - rightMajor;
}

/** Returns the older of two Docker API versions. */
export function lowerApiVersion(left: string, right: string): string {
  return compareApiVersions(left, right) <= 0 ? left : right;
}
