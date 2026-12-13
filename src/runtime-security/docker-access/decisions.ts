import type { AgentDockerObjects } from "./agent-docker-objects.ts";
import type { ContainerId, ExecId } from "./docker-object-id.ts";
import type { RouteKind, RouteMatch, RouteReference } from "./routes.ts";
import type { VolumeName } from "./volume-name.ts";

/** The read members of an agent's Docker objects that the Docker request policy consults. */
export type AgentDockerObjectsView = Pick<
  AgentDockerObjects,
  "agentId" | "hasContainer" | "hasNetwork" | "hasVolume" | "reserveAnonymousVolumeName"
>;

/** A network as the daemon identifies it. */
export interface NetworkIdentity {
  readonly id: string;
  readonly name: string;
}

/**
 * The daemon's answers for the references a request uses, looked up by the proxy before deciding.
 * `null` means the daemon knows no such container, network, or exec instance.
 */
export interface ResolvedReferences {
  containerId(reference: string): string | null;
  network(reference: string): NetworkIdentity | null;
  /** The container an exec instance runs in, as the daemon reports it. */
  containerOfExec(execId: ExecId): ContainerId | null;
}

/** The container and network names and exec instances a request uses, in its path, query, or body. */
export interface ReferenceSet {
  readonly containers: readonly string[];
  readonly networks: readonly string[];
  readonly execs: readonly ExecId[];
}

export const NO_REFERENCES: ReferenceSet = { containers: [], networks: [], execs: [] };

/** A request whose path, version, and body passed parsing, ready for the daemon's answers. */
export interface PreparedDockerRequest {
  readonly method: string;
  readonly route: RouteMatch;
  /** The API version the request is forwarded at. */
  readonly forwardVersion: string;
  readonly query: URLSearchParams;
  /** The strictly parsed body of a checked-JSON route, or `null` when it has none. */
  readonly body: Record<string, unknown> | null;
  readonly references: ReferenceSet;
}

/** The policy outcome for one request. */
export type DockerDecision =
  | {
      readonly outcome: "allow";
      readonly route: RouteKind;
      readonly forwardPath: string;
      readonly forwardQuery: URLSearchParams;
      readonly forwardBody: string | null;
      /** Generated volume names the proxy adds once the container create succeeds. */
      readonly anonymousVolumes: readonly VolumeName[];
    }
  | { readonly outcome: "deny" | "bad-request" | "not-found"; readonly reason: string };

export type AllowedDecision = Extract<DockerDecision, { outcome: "allow" }>;

export interface RuleContext {
  readonly resources: AgentDockerObjectsView;
  readonly resolved: ResolvedReferences;
}

/** Decides one prepared request of a given route kind. */
export type RouteRule = (request: PreparedDockerRequest, context: RuleContext) => DockerDecision;

export interface AllowOptions {
  readonly body?: Record<string, unknown>;
  readonly query?: URLSearchParams;
  readonly anonymousVolumes?: readonly VolumeName[];
}

/**
 * Allows a request. The forward path carries the forward version and, for a container or network
 * route, the full ID the daemon resolved; a body is forwarded as the proxy's own serialisation.
 */
export function allow(request: PreparedDockerRequest, context: RuleContext, options: AllowOptions = {}): DockerDecision {
  return {
    outcome: "allow",
    route: request.route.kind,
    forwardPath: forwardPathFor(request, context.resolved),
    forwardQuery: options.query ?? request.query,
    forwardBody: options.body === undefined ? null : JSON.stringify(options.body),
    anonymousVolumes: options.anonymousVolumes ?? [],
  };
}

export function deny(reason: string): DockerDecision {
  return { outcome: "deny", reason };
}

export function badRequest(reason: string): DockerDecision {
  return { outcome: "bad-request", reason };
}

export function notFound(reason: string): DockerDecision {
  return { outcome: "not-found", reason };
}

/** Returns a refusal reason for the first query parameter outside `allowed`, or `null`. */
export function unreviewedParameter(query: URLSearchParams, allowed: readonly string[]): string | null {
  for (const name of query.keys()) {
    if (!allowed.includes(name)) return `unreviewed parameter "${name}" is not allowed`;
  }
  return null;
}

function forwardPathFor(request: PreparedDockerRequest, resolved: ResolvedReferences): string {
  const { segments, reference } = request.route;
  const forwarded = segments.map((segment, index) =>
    reference !== null && index === reference.index ? resolvedSegment(reference, resolved) : segment,
  );
  return `/v${request.forwardVersion}/${forwarded.map(encodeURIComponent).join("/")}`;
}

function resolvedSegment(reference: RouteReference, resolved: ResolvedReferences): string {
  if (reference.type === "container") return resolved.containerId(reference.value) ?? reference.value;
  if (reference.type === "network") return resolved.network(reference.value)?.id ?? reference.value;
  return reference.value;
}
