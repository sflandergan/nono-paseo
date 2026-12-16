import type { AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import type { Deny } from "./docker-policy-decision.ts";
import type { DockerObjectReferences } from "./docker-object-references.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * The Docker field policy: which Docker objects one request field's value names, whether the agent
 * may use them, and the value the daemon receives.
 */

/** The policy for one request field; an absent `references` or `forward` leaves the value alone. */
export interface DockerFieldPolicy {
  /** The Docker objects a value names, for the proxy to resolve; tolerates any JSON shape. */
  readonly references?: (value: unknown) => DockerObjectReferences;
  /** Accepts the value or returns the denial that refuses it. */
  readonly review: (
    value: unknown,
    field: string,
    agent: AgentDockerObjectsSnapshot,
    dockerObjects: ResolvedDockerObjects,
  ) => Deny | null;
  /** The value the daemon receives; tolerates any JSON shape and returns it unchanged. */
  readonly forward?: (value: unknown, dockerObjects: ResolvedDockerObjects) => unknown;
}

/** The reviewed request fields of one object, keyed by the Docker API's exact field name. */
export type DockerFieldPolicies = Readonly<Record<string, DockerFieldPolicy>>;
