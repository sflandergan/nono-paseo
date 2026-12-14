import type { VolumeName } from "../volume-name.ts";

/**
 * The Docker policy decision: an allow carrying the request to forward, or a denial with the status
 * the proxy reports and the reason it records.
 */

/** A forwarded JSON request body that awaits the generated anonymous volume names the proxy reserves. */
export interface BodyNeedingVolumeNames {
  /** How many generated anonymous volume names the proxy reserves before calling `withNames`. */
  readonly volumeCount: number;
  /** Builds the forwarded body from the reserved names. Pure: it never changes the reserved data. */
  withNames(names: readonly VolumeName[]): string;
}

/** The request the proxy sends to the daemon after an allow: forward path, query, and body. */
export interface DockerRequestToForward {
  readonly path: string;
  readonly query: URLSearchParams;
  /** The JSON body text, `null` when none is forwarded, or a body awaiting generated volume names. */
  readonly body: string | null | BodyNeedingVolumeNames;
}

/** The category a denial reports to the Docker client. */
export type DenialStatus = "forbidden" | "malformed" | "not-found";

/** An allowed request, as the proxy will forward it. */
export interface Allow {
  readonly outcome: "allow";
  readonly request: DockerRequestToForward;
}

/** A denied request: the reported category and the reason the policy refused it. */
export interface Deny {
  readonly outcome: "deny";
  readonly status: DenialStatus;
  readonly reason: string;
}

/** The Docker request policy's outcome for one request: an allow, possibly rewritten, or a denial. */
export type DockerPolicyDecision = Allow | Deny;

/** Allows a request as the given forward request. */
export function allow(request: DockerRequestToForward): Allow {
  return { outcome: "allow", request };
}

/** Denies a request with the reason the policy rule gives and the category the proxy reports. */
export function deny(reason: string, status: DenialStatus): Deny {
  return { outcome: "deny", status, reason };
}
