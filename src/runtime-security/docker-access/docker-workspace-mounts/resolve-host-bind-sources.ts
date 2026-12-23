import { parseAbsolutePath } from "../../absolute-path.ts";
import { describeError } from "../../error-description.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { HostBindSourceResolution } from "../request-policy/resolved-docker-objects.ts";
import { resolveSymlinks } from "../symlink-resolution.ts";
import type { HostBindSource } from "./host-bind-source.ts";
import { workspaceDirectoryRefusal } from "./workspace-directory-check.ts";

/** Resolves the host bind sources of one request after checking the workspace directory. */

export type HostBindSourcesResolution =
  | { readonly kind: "refused"; readonly source: HostBindSource; readonly reason: string }
  | {
      readonly kind: "resolved";
      readonly resolutions: ReadonlyMap<HostBindSource, HostBindSourceResolution>;
    };

/** Resolves nothing for an agent without the mount permission: the request policy refuses it. */
export async function resolveHostBindSources(
  sources: readonly HostBindSource[],
  objects: AgentDockerObjects,
): Promise<HostBindSourcesResolution> {
  const [first] = sources;
  if (first === undefined || !objects.mountPermission().allowed) {
    return { kind: "resolved", resolutions: new Map() };
  }
  const refusal = await workspaceDirectoryRefusal(objects);
  if (refusal !== null) return { kind: "refused", source: first, reason: refusal };
  const resolutions = await Promise.all(
    [...new Set(sources)].map(async (source) => [source, await resolve(source)] as const),
  );
  return { kind: "resolved", resolutions: new Map(resolutions) };
}

async function resolve(source: HostBindSource): Promise<HostBindSourceResolution> {
  const normalised = parseAbsolutePath(source);
  if (normalised === null) return { kind: "unresolvable", reason: "it is not an absolute path" };
  try {
    const { path, exists } = await resolveSymlinks(normalised);
    return { kind: "resolved", path, exists };
  } catch (error) {
    return { kind: "unresolvable", reason: `it cannot be resolved: ${describeError(error)}` };
  }
}
