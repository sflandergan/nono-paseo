import { parseDockerApiVersion, type DockerApiVersion } from "../docker-api-version.ts";
import { parseExecId, type ExecId } from "../docker-object-id.ts";
import {
  containerReference,
  networkReference,
  type ContainerReference,
  type NetworkReference,
} from "../docker-object-reference.ts";

/**
 * Splitting a Docker request path into its API version and decoded segments, and matching decoded
 * segments to a reviewed route's path template.
 */

/** The object a matched path names, as the client wrote it; the proxy resolves it per request. */
export type DockerObjectInPath =
  | { readonly kind: "container"; readonly reference: ContainerReference }
  | { readonly kind: "network"; readonly reference: NetworkReference }
  | { readonly kind: "volume"; readonly name: string }
  | { readonly kind: "exec"; readonly execId: ExecId };

/** A request path split into its optional API version and decoded segments, or the denial reason. */
export type DockerApiPath =
  | { readonly version: DockerApiVersion | null; readonly segments: readonly string[] }
  | { readonly denial: string };

/** A template matched to segments, the malformed object it names, or no match at all. */
export type DockerPathMatch =
  | {
      readonly outcome: "match";
      readonly objectIndex: number | null;
      readonly objectInPath: DockerObjectInPath | null;
    }
  | { readonly outcome: "denial"; readonly denial: string }
  | { readonly outcome: "none" };

const IMAGE_PLACEHOLDER = "{image...}";

/**
 * Splits a request path into its optional `/vX.Y` version and percent-decoded segments. A segment
 * that decodes to `/`, `\`, NUL, `.`, or `..` is refused, so an encoded separator can never make the
 * daemon see a different route than the policy checked.
 */
export function splitDockerPath(pathname: string): DockerApiPath {
  const versionMatch = /^\/v(\d+\.\d+)(?=\/|$)/.exec(pathname);
  const rest = versionMatch === null ? pathname : pathname.slice(versionMatch[0].length);
  const segments: string[] = [];
  for (const raw of rest.split("/")) {
    if (raw === "") continue;
    const decoded = decodeSegment(raw);
    if (decoded === null) return { denial: `path segment "${raw}" is not allowed` };
    segments.push(decoded);
  }
  return { version: parseDockerApiVersion(versionMatch?.[1]), segments };
}

/**
 * Matches a path template to decoded segments. `{container}`, `{network}`, `{volume}`, and `{exec}`
 * match one segment and become the object named in the path; `{image...}` matches one or more
 * segments and never names an object.
 */
export function matchPathTemplate(template: string, segments: readonly string[]): DockerPathMatch {
  const tokens = template.split("/").filter((token) => token !== "");
  const imageIndex = tokens.indexOf(IMAGE_PLACEHOLDER);
  if (imageIndex !== -1) return matchImageTemplate(tokens, segments, imageIndex);
  if (tokens.length !== segments.length) return { outcome: "none" };
  let objectIndex: number | null = null;
  let objectInPath: DockerObjectInPath | null = null;
  for (const [index, token] of tokens.entries()) {
    const segment = segments[index] ?? "";
    const parsed = parseObjectPlaceholder(token, segment);
    if (parsed === null) {
      if (token !== segment) return { outcome: "none" };
      continue;
    }
    if ("denial" in parsed) return { outcome: "denial", denial: parsed.denial };
    objectIndex = index;
    objectInPath = parsed.object;
  }
  return { outcome: "match", objectIndex, objectInPath };
}

/**
 * True when some decoded path could match both templates. Every placeholder is a wildcard and
 * `{image...}` additionally matches one or more segments, so two routes with overlapping templates
 * would leave one request with an ambiguous policy.
 */
export function pathTemplatesOverlap(left: string, right: string): boolean {
  const leftTokens = templateTokens(left);
  const rightTokens = templateTokens(right);
  const leftStar = leftTokens.indexOf(IMAGE_PLACEHOLDER);
  const rightStar = rightTokens.indexOf(IMAGE_PLACEHOLDER);
  if (leftStar === -1 && rightStar === -1) {
    return (
      leftTokens.length === rightTokens.length &&
      leftTokens.every((token, index) => tokensCompatible(token, rightTokens[index] ?? ""))
    );
  }
  if (leftStar === -1) return starTemplateOverlapsFixed(leftTokens, rightTokens, rightStar);
  if (rightStar === -1) return starTemplateOverlapsFixed(rightTokens, leftTokens, leftStar);
  return twoStarTemplatesOverlap(leftTokens, rightTokens, leftStar, rightStar);
}

/** A placeholder's parsed object, the denial of a malformed value, or `null` for a literal token. */
function parseObjectPlaceholder(
  token: string,
  value: string,
): { readonly object: DockerObjectInPath } | { readonly denial: string } | null {
  switch (token) {
    case "{container}": {
      const reference = containerReference(value);
      return reference === null
        ? { denial: `container reference "${value}" is malformed` }
        : { object: { kind: "container", reference } };
    }
    case "{network}": {
      const reference = networkReference(value);
      return reference === null
        ? { denial: `network reference "${value}" is malformed` }
        : { object: { kind: "network", reference } };
    }
    case "{volume}":
      return { object: { kind: "volume", name: value } };
    case "{exec}": {
      const execId = parseExecId(value);
      return execId === null
        ? { denial: `exec ID "${value}" is malformed` }
        : { object: { kind: "exec", execId } };
    }
    default:
      return null;
  }
}

/** Matches a template whose `{image...}` placeholder spans one or more segments. */
function matchImageTemplate(
  tokens: readonly string[],
  segments: readonly string[],
  imageIndex: number,
): DockerPathMatch {
  const prefix = tokens.slice(0, imageIndex);
  const suffix = tokens.slice(imageIndex + 1);
  if (segments.length < prefix.length + suffix.length + 1) return { outcome: "none" };
  const head = segments.slice(0, prefix.length);
  const tail = segments.slice(segments.length - suffix.length);
  return sameSegments(head, prefix) && sameSegments(tail, suffix)
    ? { outcome: "match", objectIndex: null, objectInPath: null }
    : { outcome: "none" };
}

function sameSegments(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
}

function templateTokens(template: string): readonly string[] {
  return template.split("/").filter((token) => token !== "");
}

function tokensCompatible(left: string, right: string): boolean {
  return left === right || isPlaceholder(left) || isPlaceholder(right);
}

function isPlaceholder(token: string): boolean {
  return token.startsWith("{") && token.endsWith("}");
}

function starTemplateOverlapsFixed(
  fixed: readonly string[],
  starTemplate: readonly string[],
  starIndex: number,
): boolean {
  const prefix = starTemplate.slice(0, starIndex);
  const suffix = starTemplate.slice(starIndex + 1);
  if (fixed.length < prefix.length + suffix.length + 1) return false;
  const prefixMatches = prefix.every((token, index) => tokensCompatible(token, fixed[index] ?? ""));
  const suffixMatches = suffix.every((token, index) =>
    tokensCompatible(token, fixed[fixed.length - suffix.length + index] ?? ""),
  );
  return prefixMatches && suffixMatches;
}

function twoStarTemplatesOverlap(
  left: readonly string[],
  right: readonly string[],
  leftStar: number,
  rightStar: number,
): boolean {
  const prefixLength = Math.min(leftStar, rightStar);
  for (let index = 0; index < prefixLength; index += 1) {
    if (!tokensCompatible(left[index] ?? "", right[index] ?? "")) return false;
  }
  const leftSuffixLength = left.length - leftStar - 1;
  const rightSuffixLength = right.length - rightStar - 1;
  const suffixLength = Math.min(leftSuffixLength, rightSuffixLength);
  for (let index = 0; index < suffixLength; index += 1) {
    if (
      !tokensCompatible(left[left.length - 1 - index] ?? "", right[right.length - 1 - index] ?? "")
    ) {
      return false;
    }
  }
  return true;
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
