import { posix } from "node:path";
import { isPathWithin } from "../../../../absolute-path.ts";
import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import {
  parseHostBindSource,
  type HostBindSource,
} from "../../../docker-workspace-mounts/host-bind-source.ts";
import { isJsonObject } from "../../../strict-json.ts";
import { deny, type Deny } from "../../docker-policy-decision.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";

/**
 * The host bind mounts of a container create, read from a `Binds` entry or a `Mounts` entry of
 * type `bind`, and the one rule set both are judged by.
 */

/** A normalised absolute path inside a container, without a trailing slash. */
export type ContainerPath = string & { readonly [containerPathBrand]: "ContainerPath" };

export interface HostBindMount {
  readonly source: HostBindSource;
  readonly target: ContainerPath;
  readonly readOnly: boolean;
  readonly createMissingSource: boolean;
  /** The client asked for SELinux relabelling with `z` or `Z`. */
  readonly relabel: boolean;
}

declare const containerPathBrand: unique symbol;

const ACCEPTED_BIND_OPTIONS: readonly string[] = [
  "ro",
  "rw",
  "rprivate",
  "cached",
  "delegated",
  "consistent",
  "z",
  "Z",
];

/** `null` when the entry is not `<absolute source>:<target>[:<options>]`. */
export function hostBindMountOfBind(entry: unknown): HostBindMount | Deny | null {
  if (typeof entry !== "string") return null;
  const [sourcePart = "", targetPart, optionList, ...extra] = entry.split(":");
  const source = parseHostBindSource(sourcePart);
  if (source === null || targetPart === undefined) return null;
  if (extra.length > 0) return refusal(source, "a Binds entry is source:target[:options]");
  const target = parseContainerPath(targetPart);
  if (target === null) return refusal(source, `target "${targetPart}" must be absolute`);
  const options = optionList === undefined ? [] : optionList.split(",");
  const unknown = options.find((option) => !ACCEPTED_BIND_OPTIONS.includes(option));
  if (unknown !== undefined) return refusal(source, `bind option "${unknown}" is not allowed`);
  if (options.includes("ro") && options.includes("rw")) {
    return refusal(source, 'bind options "ro" and "rw" contradict each other');
  }
  return {
    source,
    target,
    readOnly: options.includes("ro"),
    createMissingSource: true,
    relabel: options.includes("z") || options.includes("Z"),
  };
}

export function isBindMountEntry(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value) && value["Type"] === "bind";
}

/** The host bind mount of a `Mounts` entry of type `bind` whose fields were already reviewed. */
export function hostBindMountOfMount(entry: Record<string, unknown>): HostBindMount | Deny {
  const source = parseHostBindSource(entry["Source"]);
  if (source === null) {
    return deny(
      `bind mount source "${String(entry["Source"])}" must be an absolute host path`,
      "forbidden",
    );
  }
  const targetPart = entry["Target"];
  const target = parseContainerPath(targetPart);
  if (target === null) return refusal(source, `target "${String(targetPart)}" must be absolute`);
  const readOnly = entry["ReadOnly"] ?? false;
  if (typeof readOnly !== "boolean") return refusal(source, "ReadOnly must be a boolean");
  const bindOptions = entry["BindOptions"];
  return {
    source,
    target,
    readOnly,
    createMissingSource: isJsonObject(bindOptions) && bindOptions["CreateMountpoint"] === true,
    relabel: false,
  };
}

/** Accepts a host bind mount only as a Docker workspace mount. */
export function reviewHostBindMount(
  mount: HostBindMount,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const permission = agent.mountPermission;
  if (!permission.allowed) {
    return refusal(
      mount.source,
      `this agent may not use Docker workspace mounts: ${permission.reason}`,
    );
  }
  const resolution = dockerObjects.hostBindSource(mount.source);
  if (resolution === null) return refusal(mount.source, "it was not resolved");
  if (resolution.kind === "unresolvable") return refusal(mount.source, resolution.reason);
  if (!isPathWithin(permission.workspaceDirectory, resolution.path)) {
    return refusal(
      mount.source,
      `it resolves outside the workspace directory "${permission.workspaceDirectory}"`,
    );
  }
  if (!resolution.exists && !mount.createMissingSource) {
    return refusal(mount.source, `the path "${resolution.path}" does not exist`);
  }
  if (mount.relabel && dockerObjects.daemonReportsSelinux() !== false) {
    return refusal(mount.source, "SELinux relabelling is not supported");
  }
  return null;
}

/** Normalises an absolute container path; `null` for anything else. */
export function parseContainerPath(value: unknown): ContainerPath | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  const normalised = posix.normalize(value);
  const trimmed =
    normalised.length > 1 && normalised.endsWith("/") ? normalised.slice(0, -1) : normalised;
  return trimmed as ContainerPath;
}

function refusal(source: HostBindSource, why: string): Deny {
  return deny(`host bind mount "${source}" is not allowed: ${why}`, "forbidden");
}
