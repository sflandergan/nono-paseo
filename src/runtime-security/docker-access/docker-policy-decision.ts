import { unreviewedParameter } from "./allowed-fields.ts";
import type { RouteKind, RouteReference } from "./docker-routes.ts";
import {
  resolvedContainerId,
  resolvedNetworkId,
  type ResolvedDockerObjects,
} from "./docker-object-resolution.ts";
import type { DockerRequestReading, RouteRule } from "./docker-request-policy.ts";
import type { VolumeName } from "./volume-name.ts";

/** The Docker request policy's outcome for one request: an allow, possibly rewritten, or a denial. */
export type DockerPolicyDecision = Allow | Deny;

/** The category a denial reports to the Docker client. */
export type DenialStatus = "forbidden" | "malformed" | "not-found";

/** An allowed request as the Docker daemon proxy will forward it. */
export interface Allow {
  readonly outcome: "allow";
  readonly route: RouteKind;
  readonly forwardPath: string;
  readonly forwardQuery: URLSearchParams;
  /** The body to forward; `null` when the request forwards none or `completeBody` awaits names. */
  readonly forwardBody: string | null;
  /** How many generated anonymous volume names the proxy reserves before calling `completeBody`. */
  readonly anonymousVolumeSlots: number;
  /** Builds the body from the reserved names; `null` when the body is already complete. */
  readonly completeBody: ((names: readonly VolumeName[]) => string) | null;
  /** Generated volume names already reserved for this request, to record after a successful create. */
  readonly anonymousVolumes: readonly VolumeName[];
}

/** A denied request: the reported category and the reason the policy refused it. */
export interface Deny {
  readonly outcome: "deny";
  readonly status: DenialStatus;
  readonly reason: string;
}

/** The optional rewrites an allowing rule applies beyond the version and every resolved full ID. */
export interface AllowRewrites {
  readonly query?: URLSearchParams;
  /** The body to forward as the proxy's own serialisation. */
  readonly body?: Record<string, unknown>;
  /** Generated anonymous volume names the proxy reserves before `completeBody` runs. */
  readonly anonymousVolumeSlots?: number;
  /** Builds the forwarded body from the reserved names, replacing `body` when it runs. */
  readonly completeBody?: (names: readonly VolumeName[]) => string;
}

/**
 * Allows a request. The forward path carries the forward version and, for a container or network
 * route, the full ID the daemon resolved; a body is forwarded as the proxy's own serialisation.
 */
export function allow(reading: DockerRequestReading, resolved: ResolvedDockerObjects, rewrites: AllowRewrites = {}): Allow {
  return {
    outcome: "allow",
    route: reading.route.kind,
    forwardPath: forwardPathFor(reading, resolved),
    forwardQuery: rewrites.query ?? reading.query,
    forwardBody: rewrites.body === undefined ? null : JSON.stringify(rewrites.body),
    anonymousVolumeSlots: rewrites.anonymousVolumeSlots ?? 0,
    completeBody: rewrites.completeBody ?? null,
    anonymousVolumes: [],
  };
}

/** Denies a request with the reason the policy rule gives and the category the proxy reports. */
export function deny(reason: string, status: DenialStatus): Deny {
  return { outcome: "deny", status, reason };
}

/** Allows the request exactly as read, apart from the forwarded version and every resolved full ID. */
export const forwardUnchanged: RouteRule = (reading, _objects, resolved) => allow(reading, resolved);

/** Allows a request when every query parameter is one of `allowed`; refuses any other parameter. */
export function onlyQueryParameters(allowed: readonly string[]): RouteRule {
  return (reading, _objects, resolved) => {
    const denial = unreviewedParameter(reading.query, allowed);
    return denial === null ? allow(reading, resolved) : deny(denial, "forbidden");
  };
}

/**
 * Completes an allow that awaits generated anonymous volume names: the proxy records the names it
 * reserved, so a successful create adds the volumes, and the forwarded body carries them.
 */
export function withCompletedBody(allowed: Allow, anonymousVolumes: readonly VolumeName[]): Allow {
  const forwardBody = allowed.completeBody === null ? allowed.forwardBody : allowed.completeBody(anonymousVolumes);
  return { ...allowed, forwardBody, anonymousVolumeSlots: 0, completeBody: null, anonymousVolumes };
}

function forwardPathFor(reading: DockerRequestReading, resolved: ResolvedDockerObjects): string {
  const { segments, reference } = reading.route;
  const forwarded = segments.map((segment, index) =>
    reference !== null && index === reference.index ? resolvedSegment(reference, resolved) : segment,
  );
  return `/v${reading.forwardVersion}/${forwarded.map(encodeURIComponent).join("/")}`;
}

function resolvedSegment(reference: RouteReference, resolved: ResolvedDockerObjects): string {
  switch (reference.type) {
    case "container":
      return resolvedContainerId(reference.value, resolved);
    case "network":
      return resolvedNetworkId(reference.value, resolved);
    default:
      return reference.value;
  }
}
