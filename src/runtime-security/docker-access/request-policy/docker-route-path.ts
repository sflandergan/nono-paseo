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
 * Matches a Docker route path to decoded segments. `{container}`, `{network}`, `{volume}`, and
 * `{exec}` match one segment and become the target Docker object; `{image...}` matches one or more
 * segments and never names a target Docker object.
 */
export function matchDockerRoutePath(
  routePath: string,
  segments: readonly string[],
): DockerRoutePathMatch {
  const routePathTokens = routePath.split("/").filter((token) => token !== "");
  const imageIndex = routePathTokens.indexOf(IMAGE_PLACEHOLDER);
  if (imageIndex !== -1) return matchImageRoutePath(routePathTokens, segments, imageIndex);
  if (routePathTokens.length !== segments.length) return { kind: "unmatched" };
  let targetIndex: number | null = null;
  let target: TargetDockerObject | null = null;
  for (const [index, token] of routePathTokens.entries()) {
    const segment = segments[index] ?? "";
    const parsed = parseTargetDockerObject(token, segment);
    if (parsed === null) {
      if (token !== segment) return { kind: "unmatched" };
      continue;
    }
    if (parsed.kind === "malformed") return { kind: "malformed", reason: parsed.reason };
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
export function dockerRoutePathsOverlap(firstRoutePath: string, secondRoutePath: string): boolean {
  const firstRoutePathTokens = routePathTokens(firstRoutePath);
  const secondRoutePathTokens = routePathTokens(secondRoutePath);
  const firstImageIndex = firstRoutePathTokens.indexOf(IMAGE_PLACEHOLDER);
  const secondImageIndex = secondRoutePathTokens.indexOf(IMAGE_PLACEHOLDER);
  if (firstImageIndex === -1 && secondImageIndex === -1) {
    return (
      firstRoutePathTokens.length === secondRoutePathTokens.length &&
      firstRoutePathTokens.every((token, index) =>
        tokensCompatible(token, secondRoutePathTokens[index] ?? ""),
      )
    );
  }
  if (firstImageIndex === -1) {
    return imageRoutePathOverlapsFixed(
      firstRoutePathTokens,
      secondRoutePathTokens,
      secondImageIndex,
    );
  }
  if (secondImageIndex === -1) {
    return imageRoutePathOverlapsFixed(
      secondRoutePathTokens,
      firstRoutePathTokens,
      firstImageIndex,
    );
  }
  return imageRoutePathsOverlap(
    firstRoutePathTokens,
    secondRoutePathTokens,
    firstImageIndex,
    secondImageIndex,
  );
}

/**
 * The container reference a matched container route's path names. Throws when the matched path
 * names no container, which the route policy's route path rules out.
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
 * exec instance, which the route policy's route path rules out.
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
 * `null` when `placeholder` is a literal token; otherwise the target the segment names, or why the
 * segment cannot name one.
 */
function parseTargetDockerObject(
  placeholder: string,
  segment: string,
):
  | { readonly kind: "target"; readonly target: TargetDockerObject }
  | { readonly kind: "malformed"; readonly reason: string }
  | null {
  switch (placeholder) {
    case "{container}": {
      const reference = containerReference(segment);
      return reference === null
        ? { kind: "malformed", reason: `container reference "${segment}" is malformed` }
        : { kind: "target", target: { kind: "container", reference } };
    }
    case "{network}": {
      const reference = networkReference(segment);
      return reference === null
        ? { kind: "malformed", reason: `network reference "${segment}" is malformed` }
        : { kind: "target", target: { kind: "network", reference } };
    }
    case "{volume}":
      return { kind: "target", target: { kind: "volume", name: segment } };
    case "{exec}": {
      const execId = parseExecId(segment);
      return execId === null
        ? { kind: "malformed", reason: `exec ID "${segment}" is malformed` }
        : { kind: "target", target: { kind: "exec", execId } };
    }
    default:
      return null;
  }
}

/** Matches a route path whose `{image...}` placeholder spans one or more segments. */
function matchImageRoutePath(
  routePathTokens: readonly string[],
  segments: readonly string[],
  imageIndex: number,
): DockerRoutePathMatch {
  const prefix = routePathTokens.slice(0, imageIndex);
  const suffix = routePathTokens.slice(imageIndex + 1);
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

function routePathTokens(routePath: string): readonly string[] {
  return routePath.split("/").filter((token) => token !== "");
}

function tokensCompatible(left: string, right: string): boolean {
  return left === right || isPlaceholder(left) || isPlaceholder(right);
}

function isPlaceholder(token: string): boolean {
  return token.startsWith("{") && token.endsWith("}");
}

/**
 * A fixed path overlaps an image route path when it is long enough for `{image...}` to take at
 * least one segment and its first and last tokens are compatible with the image path's prefix and
 * suffix.
 */
function imageRoutePathOverlapsFixed(
  fixedTokens: readonly string[],
  imageTokens: readonly string[],
  imageIndex: number,
): boolean {
  const prefix = imageTokens.slice(0, imageIndex);
  const suffix = imageTokens.slice(imageIndex + 1);
  if (fixedTokens.length < prefix.length + suffix.length + 1) return false;
  const prefixMatches = prefix.every((token, index) =>
    tokensCompatible(token, fixedTokens[index] ?? ""),
  );
  const suffixMatches = suffix.every((token, index) =>
    tokensCompatible(token, fixedTokens[fixedTokens.length - suffix.length + index] ?? ""),
  );
  return prefixMatches && suffixMatches;
}

/**
 * Two image route paths overlap when their shared-length prefixes and shared-length suffixes are
 * compatible; `{image...}` absorbs the rest of either.
 */
function imageRoutePathsOverlap(
  first: readonly string[],
  second: readonly string[],
  firstImageIndex: number,
  secondImageIndex: number,
): boolean {
  const prefixLength = Math.min(firstImageIndex, secondImageIndex);
  for (let index = 0; index < prefixLength; index += 1) {
    if (!tokensCompatible(first[index] ?? "", second[index] ?? "")) return false;
  }
  const firstSuffixLength = first.length - firstImageIndex - 1;
  const secondSuffixLength = second.length - secondImageIndex - 1;
  const suffixLength = Math.min(firstSuffixLength, secondSuffixLength);
  for (let index = 0; index < suffixLength; index += 1) {
    if (
      !tokensCompatible(
        first[first.length - 1 - index] ?? "",
        second[second.length - 1 - index] ?? "",
      )
    ) {
      return false;
    }
  }
  return true;
}
