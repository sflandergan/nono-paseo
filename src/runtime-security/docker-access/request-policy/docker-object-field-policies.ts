import type { AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import { containerReference } from "../docker-object-reference.ts";
import type { DockerFieldPolicy } from "./docker-field-policy.ts";
import { deny, type Deny } from "./docker-policy-decision.ts";
import {
  noDockerObjectReferences,
  type DockerObjectReferences,
} from "./docker-object-references.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * The field policy for a request field that names one container, shared by every Docker route
 * whose fields take `<container>[:<suffix>]` or a bare container reference.
 */

/**
 * A field policy for a `<container>[:<suffix>]` value, or with `suffix: false` a value that is only
 * the container reference. Review accepts only the agent's container; forward replaces the source
 * with the daemon's full ID. With `keepNameAsAlias`, a value without a suffix keeps the name the
 * client wrote as its alias.
 */
export function agentContainerReference(
  options: {
    readonly suffix?: boolean;
    readonly keepNameAsAlias?: boolean;
  } = {},
): DockerFieldPolicy {
  return {
    references: (value) => containerValueReferences(value, options),
    review: (value, field, agent, dockerObjects) =>
      reviewContainerValue(value, field, agent, dockerObjects, options),
    forward: (value, dockerObjects) => forwardContainerValue(value, dockerObjects, options),
  };
}

function containerSource(value: string, options: { readonly suffix?: boolean }): string {
  return options.suffix === false ? value : (value.split(":")[0] ?? "");
}

function containerValueReferences(
  value: unknown,
  options: { readonly suffix?: boolean },
): DockerObjectReferences {
  if (typeof value !== "string") return noDockerObjectReferences;
  const reference = containerReference(containerSource(value, options));
  return reference === null
    ? noDockerObjectReferences
    : { ...noDockerObjectReferences, containers: [reference] };
}

function reviewContainerValue(
  value: unknown,
  field: string,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
  options: { readonly suffix?: boolean },
): Deny | null {
  if (typeof value !== "string") return deny(`${field} must be a string`, "forbidden");
  const source = containerSource(value, options);
  const reference = containerReference(source);
  if (reference === null) return deny(`no such container: ${source}`, "not-found");
  const id = dockerObjects.containerId(reference);
  if (id === null) return deny(`no such container: ${source}`, "not-found");
  return agent.containers.has(id)
    ? null
    : deny(
        `${field} names container "${source}", which does not belong to this agent`,
        "forbidden",
      );
}

function forwardContainerValue(
  value: unknown,
  dockerObjects: ResolvedDockerObjects,
  options: { readonly suffix?: boolean; readonly keepNameAsAlias?: boolean },
): unknown {
  if (typeof value !== "string") return value;
  const source = containerSource(value, options);
  const reference = containerReference(source);
  const id = reference === null ? null : dockerObjects.containerId(reference);
  if (id === null) return value;
  // Docker would otherwise alias a link by the long ID, so a link without a suffix keeps the
  // name the client wrote as its alias.
  const suffix = options.suffix === false ? [] : value.split(":").slice(1);
  const kept = suffix.length > 0 ? suffix : options.keepNameAsAlias === true ? [source] : [];
  return [id, ...kept].join(":");
}
