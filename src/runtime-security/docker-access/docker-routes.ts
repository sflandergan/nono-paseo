import { parseDockerApiVersion, type DockerApiVersion } from "./docker-api-version.ts";
import { parseExecId, type ExecId } from "./docker-object-id.ts";
import {
  containerReference,
  networkReference,
  type ContainerReference,
  type NetworkReference,
} from "./docker-object-reference.ts";

/** How the proxy reads a request body before the policy judges it. */
export type BodyHandling = "strict-json" | "stream" | "none";

/** Every Docker route the policy knows; anything else is refused. */
export type RouteKind =
  | "ping" | "version" | "info" | "auth"
  | "image-pull" | "image-list" | "image-inspect" | "image-history" | "image-tag"
  | "image-remove" | "image-load" | "image-save" | "distribution" | "build"
  | "container-create" | "container-list" | "container-operation" | "container-archive-upload"
  | "container-update" | "container-remove"
  | "exec-create" | "exec-start" | "exec-operation"
  | "network-list" | "network-create" | "network-inspect" | "network-remove"
  | "network-connect" | "network-disconnect"
  | "volume-list" | "volume-create" | "volume-inspect" | "volume-remove"
  | "events";

/** The one container, network, volume, or exec a matched route path names, and its segment position. */
export type RouteReference =
  | { readonly type: "container"; readonly index: number; readonly value: ContainerReference }
  | { readonly type: "network"; readonly index: number; readonly value: NetworkReference }
  | { readonly type: "volume"; readonly index: number; readonly value: string }
  | { readonly type: "exec"; readonly index: number; readonly value: ExecId };

/** A request path matched to a known route. `segments` are decoded and exclude the version. */
export interface RouteMatch {
  readonly kind: RouteKind;
  readonly segments: readonly string[];
  readonly reference: RouteReference | null;
  readonly bodyHandling: BodyHandling;
}

/** A route match, or the denial reason that prevents one. */
export type RouteMatchResult =
  | { readonly matched: true; readonly route: RouteMatch }
  | { readonly matched: false; readonly denial: string };

/** A request path split into its optional API version and decoded segments, or the denial reason. */
export type ApiPath =
  | { readonly version: DockerApiVersion | null; readonly segments: readonly string[] }
  | { readonly denial: string };

interface RouteSpec {
  readonly kind: RouteKind;
  readonly methods: readonly string[];
  readonly pattern: readonly string[];
  readonly bodyHandling: BodyHandling;
}

const CONTAINER_READS = ["json", "logs", "top", "stats", "changes", "archive"] as const;
const CONTAINER_ACTIONS = [
  "start", "stop", "kill", "restart", "pause", "unpause", "wait", "attach", "resize", "rename",
] as const;

/**
 * The reviewed routes. Pattern tokens: `:container`, `:network`, `:volume`, and `:exec` match one
 * segment and become the route's reference; an `:exec` segment is parsed as an exec ID. `:image`
 * matches one or more segments (image names may contain `/`). The first spec whose method and
 * pattern match wins.
 */
const ROUTES: readonly RouteSpec[] = [
  route("ping", ["GET", "HEAD"], "_ping"),
  route("version", ["GET"], "version"),
  route("info", ["GET"], "info"),
  route("auth", ["POST"], "auth", "strict-json"),
  route("image-pull", ["POST"], "images/create"),
  route("image-list", ["GET"], "images/json"),
  route("image-load", ["POST"], "images/load", "stream"),
  route("image-save", ["GET"], "images/get"),
  route("image-inspect", ["GET"], "images/:image/json"),
  route("image-history", ["GET"], "images/:image/history"),
  route("image-tag", ["POST"], "images/:image/tag"),
  route("image-remove", ["DELETE"], "images/:image"),
  route("distribution", ["GET"], "distribution/:image/json"),
  route("build", ["POST"], "build", "stream"),
  route("container-create", ["POST"], "containers/create", "strict-json"),
  route("container-list", ["GET"], "containers/json"),
  ...CONTAINER_READS.map((action) => route("container-operation", ["GET"], `containers/:container/${action}`)),
  route("container-operation", ["HEAD"], "containers/:container/archive"),
  route("container-archive-upload", ["PUT"], "containers/:container/archive", "stream"),
  ...CONTAINER_ACTIONS.map((action) => route("container-operation", ["POST"], `containers/:container/${action}`)),
  route("container-update", ["POST"], "containers/:container/update", "strict-json"),
  route("container-remove", ["DELETE"], "containers/:container"),
  route("exec-create", ["POST"], "containers/:container/exec", "strict-json"),
  route("exec-start", ["POST"], "exec/:exec/start", "strict-json"),
  route("exec-operation", ["POST"], "exec/:exec/resize"),
  route("exec-operation", ["GET"], "exec/:exec/json"),
  route("network-list", ["GET"], "networks"),
  route("network-create", ["POST"], "networks/create", "strict-json"),
  route("network-inspect", ["GET"], "networks/:network"),
  route("network-remove", ["DELETE"], "networks/:network"),
  route("network-connect", ["POST"], "networks/:network/connect", "strict-json"),
  route("network-disconnect", ["POST"], "networks/:network/disconnect", "strict-json"),
  route("volume-list", ["GET"], "volumes"),
  route("volume-create", ["POST"], "volumes/create", "strict-json"),
  route("volume-inspect", ["GET"], "volumes/:volume"),
  route("volume-remove", ["DELETE"], "volumes/:volume"),
  route("events", ["GET"], "events"),
];

/**
 * Splits a request path into its optional `/vX.Y` version and percent-decoded segments. A segment
 * that decodes to `/`, `\`, NUL, `.`, or `..` is refused, so an encoded separator can never make the
 * daemon see a different route than the policy checked.
 */
export function splitApiPath(rawPath: string): ApiPath {
  const versionMatch = /^\/v(\d+\.\d+)(?=\/|$)/.exec(rawPath);
  const rest = versionMatch === null ? rawPath : rawPath.slice(versionMatch[0].length);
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
 * Matches a method and decoded segments to a reviewed route, or reports the malformed exec ID that
 * prevents a match; `null` when no reviewed route matches at all.
 */
export function matchRoute(method: string, segments: readonly string[]): RouteMatchResult | null {
  for (const spec of ROUTES) {
    if (!spec.methods.includes(method)) continue;
    const matched = matchPattern(spec.pattern, segments);
    if (matched === NO_MATCH) continue;
    if (matched !== null && "denial" in matched) return { matched: false, denial: matched.denial };
    return { matched: true, route: { kind: spec.kind, segments, reference: matched, bodyHandling: spec.bodyHandling } };
  }
  return null;
}

const NO_MATCH = Symbol("no match");

type PatternMatch = RouteReference | { readonly denial: string } | null | typeof NO_MATCH;

function matchPattern(pattern: readonly string[], segments: readonly string[]): PatternMatch {
  const imageIndex = pattern.indexOf(":image");
  if (imageIndex !== -1) return matchImagePattern(pattern, segments, imageIndex);
  if (pattern.length !== segments.length) return NO_MATCH;
  let reference: RouteReference | null = null;
  for (const [index, token] of pattern.entries()) {
    const segment = segments[index] ?? "";
    if (token.startsWith(":")) {
      const parsed = parseReference(token.slice(1) as RouteReference["type"], index, segment);
      if ("denial" in parsed) return parsed;
      reference = parsed.reference;
    } else if (token !== segment) {
      return NO_MATCH;
    }
  }
  return reference;
}

/** A path's reference parsed into its value object; a reference that fails parsing is a denial. */
function parseReference(
  type: RouteReference["type"],
  index: number,
  value: string,
): { readonly reference: RouteReference } | { readonly denial: string } {
  switch (type) {
    case "container": {
      const reference = containerReference(value);
      return reference === null
        ? { denial: `container reference "${value}" is malformed` }
        : { reference: { type, index, value: reference } };
    }
    case "network": {
      const reference = networkReference(value);
      return reference === null
        ? { denial: `network reference "${value}" is malformed` }
        : { reference: { type, index, value: reference } };
    }
    case "volume":
      return { reference: { type, index, value } };
    case "exec": {
      const execId = parseExecId(value);
      return execId === null
        ? { denial: `exec ID "${value}" is malformed` }
        : { reference: { type, index, value: execId } };
    }
  }
}

function matchImagePattern(pattern: readonly string[], segments: readonly string[], imageIndex: number): null | typeof NO_MATCH {
  const prefix = pattern.slice(0, imageIndex);
  const suffix = pattern.slice(imageIndex + 1);
  if (segments.length < prefix.length + suffix.length + 1) return NO_MATCH;
  const head = segments.slice(0, prefix.length);
  const tail = segments.slice(segments.length - suffix.length);
  return sameSegments(head, prefix) && sameSegments(tail, suffix) ? null : NO_MATCH;
}

function sameSegments(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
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

function route(kind: RouteKind, methods: readonly string[], pattern: string, bodyHandling: BodyHandling = "none"): RouteSpec {
  return { kind, methods, pattern: pattern.split("/"), bodyHandling };
}
