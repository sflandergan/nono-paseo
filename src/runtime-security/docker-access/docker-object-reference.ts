declare const containerReferenceBrand: unique symbol;
declare const networkReferenceBrand: unique symbol;

/**
 * What a Docker client uses to name a container: its name, short ID, or full ID.
 *
 * Created only by `containerReference` from an untrusted client value. It is a distinct type from
 * `NetworkReference` and `ContainerId`, so a network reference can never be resolved as a container
 * and a reference is never accepted where the daemon's full ID is required. A name can point to a
 * different object after the one it named is removed, so the proxy resolves it per request.
 */
export type ContainerReference = string & { readonly [containerReferenceBrand]: "ContainerReference" };

/**
 * What a Docker client uses to name a network: its name, short ID, or full ID.
 *
 * Created only by `networkReference` from an untrusted client value, and distinct from
 * `ContainerReference` so the two can never be resolved as each other.
 */
export type NetworkReference = string & { readonly [networkReferenceBrand]: "NetworkReference" };

const PATH_SEPARATOR_OR_NUL = /[/\\\0]/;

/** Returns a container reference that is non-empty and free of `/`, `\`, and NUL, or `null`. */
export function containerReference(value: string): ContainerReference | null {
  return isObjectReference(value) ? (value as ContainerReference) : null;
}

/** Returns a network reference that is non-empty and free of `/`, `\`, and NUL, or `null`. */
export function networkReference(value: string): NetworkReference | null {
  return isObjectReference(value) ? (value as NetworkReference) : null;
}

function isObjectReference(value: string): boolean {
  return value !== "" && !PATH_SEPARATOR_OR_NUL.test(value);
}
