import type { ResolvedPath } from "../resolved-path.ts";
import type { VolumeName } from "../volume-name.ts";

/**
 * The Docker policy decision: an allow carrying the request to forward, or a denial with the status
 * the proxy reports and the reason it records.
 */

/** A forwarded JSON request body that awaits the generated anonymous volume names the proxy reserves. */
export interface BodyNeedingVolumeNames {
  /**
   * Calls `reserveName` once per anonymous volume in Binds, Volumes, and Mounts order and returns the
   * completed body text. Never changes the reviewed body.
   */
  complete(reserveName: () => VolumeName): string;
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

/** What the proxy must do before it forwards a create with Docker workspace mounts. */
export interface DockerWorkspaceMountPreparation {
  /** Missing sources inside the workspace directory. */
  readonly directoriesToCreate: readonly ResolvedPath[];
}

/** An allowed request, as the proxy will forward it. */
export interface Allow {
  readonly decision: "allow";
  readonly request: DockerRequestToForward;
  readonly dockerWorkspaceMounts?: DockerWorkspaceMountPreparation;
}

/** A denied request: the reported category and the reason the policy refused it. */
export interface Deny {
  readonly decision: "deny";
  readonly status: DenialStatus;
  readonly reason: string;
}

/** The Docker request policy's decision for one request: an allow, possibly rewritten, or a denial. */
export type DockerPolicyDecision = Allow | Deny;

/**
 * True when a policy stage's result is a denial. Every stage returns either its own result or a
 * denial, so this guard is the check each stage result uses to tell the two apart.
 */
export function isDeny(value: object): value is Deny {
  return "decision" in value && value.decision === "deny";
}

/** Allows a request as the given forward request. */
export function allow(request: DockerRequestToForward): Allow {
  return { decision: "allow", request };
}

/** Denies a request with the reason the policy rule gives and the category the proxy reports. */
export function deny(reason: string, status: DenialStatus): Deny {
  return { decision: "deny", status, reason };
}
