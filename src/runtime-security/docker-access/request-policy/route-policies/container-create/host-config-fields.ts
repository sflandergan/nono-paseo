import {
  listOf,
  mustBeEmpty,
  nestedFields,
  oneOf,
  unrestricted,
} from "../../docker-field-policy-expressions.ts";
import type { DockerFieldPolicies } from "../../docker-field-policy.ts";
import { agentContainerReference } from "../../docker-object-field-policies.ts";
import { resourceLimitFields } from "../../resource-limit-fields.ts";
import { bindsField, mountsField } from "./mount-fields.ts";
import { containerNamespaceMode, networkMode } from "./network-mode-fields.ts";
import { tmpfsField } from "./tmpfs-fields.ts";

/**
 * The reviewed `HostConfig` fields of a container create body: resource limits, the agent's volumes
 * and containers, and the namespace modes a sandboxed container may use.
 */

export const hostConfigFields: DockerFieldPolicies = {
  ...resourceLimitFields,
  Binds: bindsField,
  ContainerIDFile: mustBeEmpty,
  LogConfig: nestedFields({
    Type: oneOf(["", "json-file", "local", "none"]),
    Config: unrestricted,
  }),
  NetworkMode: networkMode,
  PortBindings: unrestricted,
  RestartPolicy: unrestricted,
  AutoRemove: unrestricted,
  VolumeDriver: oneOf(["", "local"]),
  VolumesFrom: listOf(agentContainerReference()),
  Mounts: mountsField,
  ConsoleSize: unrestricted,
  Annotations: mustBeEmpty,
  CapAdd: mustBeEmpty,
  CapDrop: unrestricted,
  CgroupnsMode: oneOf(["", "private"]),
  Dns: unrestricted,
  DnsOptions: unrestricted,
  DnsSearch: unrestricted,
  ExtraHosts: unrestricted,
  GroupAdd: unrestricted,
  IpcMode: containerNamespaceMode(["", "none", "private", "shareable"]),
  Cgroup: mustBeEmpty,
  Links: listOf(agentContainerReference({ keepNameAsAlias: true })),
  OomScoreAdj: unrestricted,
  PidMode: containerNamespaceMode([""]),
  Privileged: mustBeEmpty,
  PublishAllPorts: unrestricted,
  ReadonlyRootfs: unrestricted,
  SecurityOpt: listOf(oneOf(["no-new-privileges", "no-new-privileges:true"])),
  StorageOpt: mustBeEmpty,
  Tmpfs: tmpfsField,
  UTSMode: oneOf([""]),
  UsernsMode: oneOf([""]),
  ShmSize: unrestricted,
  Sysctls: mustBeEmpty,
  Runtime: mustBeEmpty,
  Isolation: mustBeEmpty,
  MaskedPaths: mustBeEmpty,
  ReadonlyPaths: mustBeEmpty,
  Init: unrestricted,
};
