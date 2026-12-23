import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** Absolute, normalised host paths and containment between them. */

declare const absolutePathBrand: unique symbol;

/** An absolute path without `.`, `..`, or a trailing slash; it may name a file or nothing. */
export type AbsolutePath = string & { readonly [absolutePathBrand]: "AbsolutePath" };

/** Normalises an absolute path; `null` for anything else. */
export function parseAbsolutePath(path: unknown): AbsolutePath | null {
  return typeof path === "string" && isAbsolute(path) ? (resolve(path) as AbsolutePath) : null;
}

/** Names a path below an absolute one; it need not exist. */
export function joinAbsolutePath(base: AbsolutePath, ...segments: string[]): AbsolutePath {
  return resolve(join(base, ...segments)) as AbsolutePath;
}

/** Reports whether `candidate` is `scope` itself or lies beneath it; neither has to exist. */
export function isPathWithin(scope: AbsolutePath, candidate: AbsolutePath): boolean {
  const difference = relative(scope, candidate);
  if (difference === "") {
    return true;
  }
  return !isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`);
}
