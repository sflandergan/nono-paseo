import { parseExecId, type ExecId } from "../docker-object-id.ts";
import {
  containerReference,
  networkReference,
  type ContainerReference,
  type NetworkReference,
} from "../docker-object-reference.ts";
import { parseVolumeName } from "../volume-name.ts";
import {
  noDockerObjectReferences,
  type DockerObjectReferences,
} from "./docker-object-references.ts";

/**
 * Matches a request's decoded path segments to a Docker route's path, naming the target Docker
 * object and the Docker object references it uses, and detects two Docker route paths that could
 * match the same request.
 */

/**
 * The target Docker object a matched path names, as the client wrote it; the proxy resolves it per
 * request.
 */
export type TargetDockerObject =
  | { readonly kind: "container"; readonly reference: ContainerReference }
  | { readonly kind: "network"; readonly reference: NetworkReference }
  | { readonly kind: "volume"; readonly name: string }
  | { readonly kind: "exec"; readonly execId: ExecId };

/** A route path matched to segments, the malformed target it names, or no match at all. */
export type DockerRoutePathMatch =
  | {
      readonly kind: "matched";
      readonly targetIndex: number | null;
      readonly target: TargetDockerObject | null;
    }
  | { readonly kind: "malformed"; readonly reason: string }
  | { readonly kind: "unmatched" };

const IMAGE_PLACEHOLDER = "{image...}";

/**
 * Matches a Docker route's path to decoded segments. `{container}`, `{network}`, `{volume}`, and
 * `{exec}` match one segment and become the target Docker object; `{image...}` matches one or more
 * segments and never names a target Docker object.
 */
export function matchDockerRoutePath(
  template: string,
  segments: readonly string[],
): DockerRoutePathMatch {
  const tokens = template.split("/").filter((token) => token !== "");
  const imageIndex = tokens.indexOf(IMAGE_PLACEHOLDER);
  if (imageIndex !== -1) return matchImageTemplate(tokens, segments, imageIndex);
  if (tokens.length !== segments.length) return { kind: "unmatched" };
  let targetIndex: number | null = null;
  let target: TargetDockerObject | null = null;
  for (const [index, token] of tokens.entries()) {
    const segment = segments[index] ?? "";
    const parsed = parseObjectPlaceholder(token, segment);
    if (parsed === null) {
      if (token !== segment) return { kind: "unmatched" };
      continue;
    }
    if ("reason" in parsed) return { kind: "malformed", reason: parsed.reason };
    targetIndex = index;
    target = parsed.target;
  }
  return { kind: "matched", targetIndex, target };
}

/**
 * True when some decoded path could match both Docker route paths. Every placeholder is a wildcard
 * and `{image...}` additionally matches one or more segments, so two routes with overlapping paths
 * would leave one request with an ambiguous policy.
 */
export function dockerRoutePathsOverlap(left: string, right: string): boolean {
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

/**
 * The container reference a matched container route's path names. Throws when the matched path
 * names no container, which the route policy's path template rules out.
 */
export function targetContainerReference(routeMatch: {
  readonly target: TargetDockerObject | null;
}): ContainerReference {
  const target = routeMatch.target;
  if (target?.kind !== "container") {
    throw new Error("A container route's path must name a container.");
  }
  return target.reference;
}

/**
 * The exec instance ID a matched exec route's path names. Throws when the matched path names no
 * exec instance, which the route policy's path template rules out.
 */
export function targetExecId(routeMatch: { readonly target: TargetDockerObject | null }): ExecId {
  const target = routeMatch.target;
  if (target?.kind !== "exec") {
    throw new Error("An exec route's path must name an exec instance.");
  }
  return target.execId;
}

/**
 * The Docker object references a matched path's target names; empty when the path names no target
 * or a volume name that does not parse.
 */
export function dockerObjectReferencesInPath(
  target: TargetDockerObject | null,
): DockerObjectReferences {
  switch (target?.kind) {
    case "container":
      return { ...noDockerObjectReferences, containers: [target.reference] };
    case "network":
      return { ...noDockerObjectReferences, networks: [target.reference] };
    case "exec":
      return { ...noDockerObjectReferences, execInstances: [target.execId] };
    case "volume": {
      const name = parseVolumeName(target.name);
      return name === null
        ? noDockerObjectReferences
        : { ...noDockerObjectReferences, volumeNames: [name] };
    }
    default:
      return noDockerObjectReferences;
  }
}

/**
 * A placeholder's parsed target Docker object, the reason a malformed value is refused, or `null`
 * for a literal token.
 */
function parseObjectPlaceholder(
  token: string,
  value: string,
): { readonly target: TargetDockerObject } | { readonly reason: string } | null {
  switch (token) {
    case "{container}": {
      const reference = containerReference(value);
      return reference === null
        ? { reason: `container reference "${value}" is malformed` }
        : { target: { kind: "container", reference } };
    }
    case "{network}": {
      const reference = networkReference(value);
      return reference === null
        ? { reason: `network reference "${value}" is malformed` }
        : { target: { kind: "network", reference } };
    }
    case "{volume}":
      return { target: { kind: "volume", name: value } };
    case "{exec}": {
      const execId = parseExecId(value);
      return execId === null
        ? { reason: `exec ID "${value}" is malformed` }
        : { target: { kind: "exec", execId } };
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
): DockerRoutePathMatch {
  const prefix = tokens.slice(0, imageIndex);
  const suffix = tokens.slice(imageIndex + 1);
  if (segments.length < prefix.length + suffix.length + 1) return { kind: "unmatched" };
  const head = segments.slice(0, prefix.length);
  const tail = segments.slice(segments.length - suffix.length);
  return sameSegments(head, prefix) && sameSegments(tail, suffix)
    ? { kind: "matched", targetIndex: null, target: null }
    : { kind: "unmatched" };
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
