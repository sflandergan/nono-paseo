import { containerReference } from "../docker-object-reference.ts";
import type { DockerFieldPolicy } from "./docker-field-policy.ts";
import { deny } from "./docker-policy-decision.ts";
import { noDockerObjectReferences } from "./docker-object-references.ts";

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
  const sourceOf = (value: string): string =>
    options.suffix === false ? value : (value.split(":")[0] ?? "");
  return {
    references: (value) => {
      if (typeof value !== "string") return noDockerObjectReferences;
      const reference = containerReference(sourceOf(value));
      return reference === null
        ? noDockerObjectReferences
        : { ...noDockerObjectReferences, containers: [reference] };
    },
    review: (value, field, agent, dockerObjects) => {
      if (typeof value !== "string") return deny(`${field} must be a string`, "forbidden");
      const source = sourceOf(value);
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
    },
    forward: (value, dockerObjects) => {
      if (typeof value !== "string") return value;
      const source = sourceOf(value);
      const reference = containerReference(source);
      const id = reference === null ? null : dockerObjects.containerId(reference);
      if (id === null) return value;
      // Docker would otherwise alias a link by the long ID, so a link without a suffix keeps the
      // name the client wrote as its alias.
      const suffix = options.suffix === false ? [] : value.split(":").slice(1);
      const kept = suffix.length > 0 ? suffix : options.keepNameAsAlias === true ? [source] : [];
      return [id, ...kept].join(":");
    },
  };
}
