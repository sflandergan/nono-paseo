import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
import type { AgentDockerObject, AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import type { DockerApiVersion } from "../docker-api-version.ts";
import type { VolumeName } from "../volume-name.ts";
import type { DockerFieldPolicies } from "./docker-field-policy.ts";
import type { DockerObjectReferences } from "./docker-object-references.ts";
import type { TargetDockerObject } from "./docker-route-path.ts";
import type { DockerPolicyDecision, DockerRequestToForward } from "./docker-policy-decision.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * The shape of a Docker route policy and of a request as it moves through the policy pipeline:
 * matched, parsed, then reviewed and ready to forward.
 */

/** A reviewed Docker API endpoint: its name, methods, and path template. */
export interface DockerRoute {
  /** The route's stable name, for denial messages and test titles, such as "container-start". */
  readonly name: string;
  readonly methods: readonly string[];
  /** A path template such as "/containers/{container}/start"; `{image...}` spans segments. */
  readonly path: string;
}

/** How a route's request body is handled: none, a piped stream, or reviewed JSON fields. */
export type DockerRequestBody =
  | { readonly kind: "none" }
  | { readonly kind: "stream" }
  | { readonly kind: "json"; readonly fields: DockerFieldPolicies };

/** What the proxy does with the daemon's reply for one route: headers, body, and object changes. */
export interface DaemonResponseHandling {
  readonly headers?: (
    headers: IncomingHttpHeaders,
    context: DaemonResponseContext,
  ) => OutgoingHttpHeaders;
  readonly body?: (
    daemonBody: unknown,
    agent: AgentDockerObjectsSnapshot,
    context: DaemonResponseContext,
  ) => unknown;
  /** Runs only after a 2xx reply; the changes the proxy applies to the agent's Docker objects. */
  readonly changes?: (
    daemonBody: unknown,
    context: DaemonResponseContext,
  ) => readonly AgentDockerObjectChange[];
}

/** The request and daemon answers a route's response handling may inspect. */
export interface DaemonResponseContext {
  readonly request: ParsedDockerRequest;
  readonly dockerObjects: ResolvedDockerObjects;
  readonly daemonApiVersion: DockerApiVersion;
  /** The volume names the proxy reserved for this request. */
  readonly reservedVolumeNames: readonly VolumeName[];
}

/** A container, network, or volume that a reviewed reply creates or removes. */
export type AgentDockerObjectChange = {
  readonly change: "created" | "removed";
  readonly object: AgentDockerObject;
};

/** The complete, self-contained rule set for one Docker API route. */
export interface DockerRoutePolicy {
  readonly route: DockerRoute;
  /** A parameter is allowed only if listed; `{}` allows none. */
  readonly queryParameters: DockerFieldPolicies;
  readonly requestBody: DockerRequestBody;
  /**
   * The route switches the connection to a raw stream (attach, exec start); only such routes accept
   * an HTTP upgrade. Omitted: an upgrade request is denied.
   */
  readonly upgrade?: true;
  /** Omitted: allow the request as reviewed. */
  readonly decide?: (
    request: ReviewedDockerRequest,
    agent: AgentDockerObjectsSnapshot,
    dockerObjects: ResolvedDockerObjects,
  ) => DockerPolicyDecision;
  /** Omitted: pipe the daemon's reply unchanged. */
  readonly daemonResponse?: DaemonResponseHandling;
}

/**
 * A request matched to a route policy: the version it asked for and the target Docker object its
 * path names.
 */
export interface DockerRouteMatch {
  readonly policy: DockerRoutePolicy;
  readonly version: DockerApiVersion | null;
  /** Decoded path segments, without the API version. */
  readonly segments: readonly string[];
  /** The segment index of the path's target Docker object, or `null` when the path names none. */
  readonly targetIndex: number | null;
  readonly target: TargetDockerObject | null;
}

/** A request after the first policy stage: matched route, forward version, query, body, and references. */
export interface ParsedDockerRequest {
  readonly routeMatch: DockerRouteMatch;
  /** The API version the request is forwarded at. */
  readonly forwardVersion: DockerApiVersion;
  readonly query: URLSearchParams;
  /** The strictly parsed JSON body, or `null` when the route has none. */
  readonly body: Record<string, unknown> | null;
  readonly references: DockerObjectReferences;
}

/**
 * A parsed request after field review, with every name replaced by its full ID: the input of a
 * route policy's `decide` and the source of the request the proxy forwards.
 */
export interface ReviewedDockerRequest {
  readonly routeMatch: DockerRouteMatch;
  /** The reviewed body, or `null` when the route has none. */
  readonly body: Record<string, unknown> | null;
  /** The reviewed query, with every value passed through its field policy's `forward`. */
  readonly query: URLSearchParams;
  readonly forward: DockerRequestToForward;
}
