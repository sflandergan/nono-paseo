import { parseAbsolutePath, type AbsolutePath } from "../absolute-path.ts";

/** An absolute, normalised host path with its symlinks followed; it may not exist. */

declare const resolvedPathBrand: unique symbol;

export type ResolvedPath = AbsolutePath & { readonly [resolvedPathBrand]: "ResolvedPath" };

/** A normalised absolute path, or `null`; the caller vouches that symlinks were followed. */
export function parseResolvedPath(value: unknown): ResolvedPath | null {
  return typeof value === "string" && parseAbsolutePath(value) === value
    ? (value as ResolvedPath)
    : null;
}
