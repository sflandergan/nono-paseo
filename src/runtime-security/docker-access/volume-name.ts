/**
 * The validated Docker volume name value object and the reserved prefix of generated anonymous
 * volume names.
 */

declare const volumeNameBrand: unique symbol;

/**
 * A Docker volume name.
 *
 * Volumes are identified by name rather than by a daemon ID. Only `parseVolumeName` creates it,
 * from a daemon answer or the file that keeps an agent's Docker objects.
 */
export type VolumeName = string & { readonly [volumeNameBrand]: "VolumeName" };

/**
 * Docker access names an agent's anonymous volumes with this prefix; no agent may create a
 * volume under it, so a generated name can never already belong to someone else.
 */
export const GENERATED_VOLUME_NAME_PREFIX = "nono-paseo-";

const VOLUME_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/;

/** Returns a name matching Docker's volume naming rule, or `null` for anything else. */
export function parseVolumeName(value: unknown): VolumeName | null {
  return typeof value === "string" && VOLUME_NAME_PATTERN.test(value)
    ? (value as VolumeName)
    : null;
}

/** Returns whether a volume name carries the reserved prefix of generated anonymous volumes. */
export function isGeneratedVolumeName(name: VolumeName): boolean {
  return name.startsWith(GENERATED_VOLUME_NAME_PREFIX);
}
