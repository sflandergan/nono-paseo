declare const volumeNameBrand: unique symbol;

/**
 * A Docker volume name.
 *
 * Volumes are identified by name rather than by a daemon ID. Only `parseVolumeName` creates it,
 * from a daemon answer or the file that keeps an agent's Docker objects.
 */
export type VolumeName = string & { readonly [volumeNameBrand]: "VolumeName" };

const VOLUME_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/;

/** Returns a name matching Docker's volume naming rule, or `null` for anything else. */
export function parseVolumeName(value: unknown): VolumeName | null {
  return typeof value === "string" && VOLUME_NAME_PATTERN.test(value)
    ? (value as VolumeName)
    : null;
}
