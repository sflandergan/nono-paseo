import { parseDockerApiVersion, type DockerApiVersion } from "../docker-api-version.ts";

/**
 * Parses a Docker request path into its optional API version and decoded segments.
 */

/**
 * A request path split into its optional API version and decoded segments, or the reason it is
 * refused.
 */
export type DockerApiPath =
  | { readonly version: DockerApiVersion | null; readonly segments: readonly string[] }
  | { readonly reason: string };

/**
 * Parses a request path into its optional `/vX.Y` version and percent-decoded segments. A segment
 * that decodes to `/`, `\`, NUL, `.`, or `..` is refused, so an encoded separator can never make the
 * daemon see a different route than the policy checked.
 */
export function parseDockerApiPath(pathname: string): DockerApiPath {
  const versionMatch = /^\/v(\d+\.\d+)(?=\/|$)/.exec(pathname);
  const rest = versionMatch === null ? pathname : pathname.slice(versionMatch[0].length);
  const segments: string[] = [];
  for (const raw of rest.split("/")) {
    if (raw === "") continue;
    const decoded = decodeSegment(raw);
    if (decoded === null) return { reason: `path segment "${raw}" is not allowed` };
    segments.push(decoded);
  }
  return { version: parseDockerApiVersion(versionMatch?.[1]), segments };
}

function decodeSegment(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return decoded === "." || decoded === ".." || /[/\\\0]/.test(decoded) ? null : decoded;
}
