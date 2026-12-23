import { isJsonObject } from "../../../../json-object.ts";
import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import { parseVolumeName } from "../../../volume-name.ts";
import {
  listOf,
  mustBeEmpty,
  nestedFields,
  oneOf,
  text,
  unrestricted,
} from "../../docker-field-policy-expressions.ts";
import type { DockerFieldPolicies, DockerFieldPolicy } from "../../docker-field-policy.ts";
import { deny, isDeny, type Deny } from "../../docker-policy-decision.ts";
import {
  noDockerObjectReferences,
  type DockerObjectReferences,
} from "../../docker-object-references.ts";
import { reviewFields } from "../../request-fields.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";
import {
  hostBindMountOfBind,
  hostBindMountOfMount,
  isBindMountEntry,
  reviewHostBindMount,
  type HostBindMount,
} from "./host-bind-mounts.ts";
import { tmpfsOptionsField } from "./tmpfs-fields.ts";

/**
 * The `Binds`, `Volumes`, and `Mounts` field policies of a container create body: the agent's named
 * volumes, generated anonymous volumes, temporary mounts, and Docker workspace mounts.
 */

/** The reviewed fields of one `HostConfig.Mounts` entry. */
const mountFields: DockerFieldPolicies = {
  Type: mountType(),
  Source: text,
  Target: text,
  ReadOnly: unrestricted,
  Consistency: unrestricted,
  VolumeOptions: nestedFields({
    NoCopy: unrestricted,
    Labels: unrestricted,
    DriverConfig: mustBeEmpty,
    // Docker resolves Subpath beneath the volume without following symlinks and mounts the opened
    // directory (moby `safepath`), and the volume must be the agent's own, so a subpath cannot reach
    // host files.
    Subpath: text,
  }),
  TmpfsOptions: nestedFields({
    SizeBytes: unrestricted,
    Mode: unrestricted,
    Options: tmpfsOptionsField,
  }),
  BindOptions: mustBeEmpty,
  ImageOptions: mustBeEmpty,
  ClusterOptions: mustBeEmpty,
};

/** The reviewed fields of a `HostConfig.Mounts` entry of type `bind`. */
const bindMountFields: DockerFieldPolicies = {
  ...mountFields,
  VolumeOptions: mustBeEmpty,
  TmpfsOptions: mustBeEmpty,
  BindOptions: nestedFields({
    CreateMountpoint: unrestricted,
    Propagation: oneOf(["", "rprivate"]),
  }),
};

/** A `Binds` list: bare container paths (anonymous volumes) or the agent's named volumes. */
export const bindsField: DockerFieldPolicy = listOf(bindEntry());

/** A `Volumes` map whose keys are the absolute container paths of anonymous volumes. */
export const volumesField: DockerFieldPolicy = {
  review: (value) => {
    if (value === undefined || value === null) return null;
    if (!isJsonObject(value)) return deny("Volumes must be an object", "forbidden");
    const relative = Object.keys(value).find((target) => !target.startsWith("/"));
    return relative === undefined
      ? null
      : deny(
          `anonymous volume target "${relative}" must be an absolute container path`,
          "forbidden",
        );
  },
};

/** A `Mounts` list: the agent's named volumes, anonymous volume mounts, and tmpfs mounts. */
export const mountsField: DockerFieldPolicy = listOf(mountEntry());

function bindEntry(): DockerFieldPolicy {
  return {
    references: (value) => hostBindReferences(hostBindMountOfBind(value)),
    review: (value, _field, agent, dockerObjects) => {
      if (typeof value !== "string" || value === "") {
        return deny("Binds entries must be non-empty strings", "forbidden");
      }
      const hostBind = hostBindMountOfBind(value);
      if (hostBind !== null) {
        return isDeny(hostBind) ? hostBind : reviewHostBindMount(hostBind, agent, dockerObjects);
      }
      const [source = "", ...rest] = value.split(":");
      if (rest.length === 0) {
        return source.startsWith("/")
          ? null
          : deny(
              `anonymous volume target "${value}" must be an absolute container path`,
              "forbidden",
            );
      }
      if (source === "" || /^[/~.]/.test(source) || /[/\\]/.test(source)) {
        return deny(
          `host bind mount "${source}" is not allowed; mount one of the agent's named volumes instead`,
          "forbidden",
        );
      }
      const name = parseVolumeName(source);
      return name !== null && agent.volumes.has(name)
        ? null
        : deny(`volume "${source}" does not belong to this agent`, "forbidden");
    },
  };
}

function mountEntry(): DockerFieldPolicy {
  return {
    references: (value) =>
      isBindMountEntry(value)
        ? hostBindReferences(hostBindMountOfMount(value))
        : noDockerObjectReferences,
    review: (value, field, agent, dockerObjects) => {
      if (!isJsonObject(value)) return deny(`${field} entries must be objects`, "forbidden");
      if (isBindMountEntry(value)) return reviewBindMount(value, agent, dockerObjects);
      const denial = reviewFields(mountFields, value, "mount", agent, dockerObjects);
      if (denial !== null) return denial;
      const source = value["Source"];
      const hasSource = typeof source === "string" && source !== "";
      if (value["Type"] === "tmpfs") {
        return hasSource ? deny("a tmpfs mount must not have a Source", "forbidden") : null;
      }
      const name = parseVolumeName(source);
      return !hasSource || (name !== null && agent.volumes.has(name))
        ? null
        : deny(`volume "${String(source)}" does not belong to this agent`, "forbidden");
    },
  };
}

function mountType(): DockerFieldPolicy {
  return {
    review: (value) =>
      value === "volume" || value === "tmpfs" || value === "bind"
        ? null
        : deny(
            `mount type "${String(value)}" is not allowed; only bind, volume, and tmpfs mounts are reviewed`,
            "forbidden",
          ),
  };
}

function reviewBindMount(
  entry: Record<string, unknown>,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const denial = reviewFields(bindMountFields, entry, "mount", agent, dockerObjects);
  if (denial !== null) return denial;
  const hostBind = hostBindMountOfMount(entry);
  return isDeny(hostBind) ? hostBind : reviewHostBindMount(hostBind, agent, dockerObjects);
}

function hostBindReferences(hostBind: HostBindMount | Deny | null): DockerObjectReferences {
  return hostBind === null || isDeny(hostBind)
    ? noDockerObjectReferences
    : {
        ...noDockerObjectReferences,
        hostBindSources: [hostBind.source],
        selinuxRelabel: hostBind.relabel,
      };
}
