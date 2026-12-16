import { containerReference, type ContainerReference } from "../docker-object-reference.ts";

/**
 * The `container:<reference>` namespace mode: its prefix and the parser of the container reference
 * it names. No other module spells the prefix.
 */

/** The prefix of a Docker mode that names another container, such as `container:<id>`. */
export const CONTAINER_MODE_PREFIX = "container:";

/** Returns the container reference a `container:<reference>` namespace mode names, or `null`. */
export function parseContainerMode(mode: string): ContainerReference | null {
  return mode.startsWith(CONTAINER_MODE_PREFIX)
    ? containerReference(mode.slice(CONTAINER_MODE_PREFIX.length))
    : null;
}
