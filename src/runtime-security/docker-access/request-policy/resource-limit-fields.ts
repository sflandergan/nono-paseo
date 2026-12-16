import { mustBeEmpty, unrestricted } from "./docker-field-policy-expressions.ts";
import type { DockerFieldPolicies } from "./docker-field-policy.ts";

/**
 * The reviewed resource-limit request fields: host cgroup and device fields must stay empty, every
 * other limit is the agent's to set. Shared by container update and container create.
 */

export const resourceLimitFields: DockerFieldPolicies = {
  CpuShares: unrestricted,
  Memory: unrestricted,
  NanoCpus: unrestricted,
  CgroupParent: mustBeEmpty,
  BlkioWeight: unrestricted,
  BlkioWeightDevice: unrestricted,
  BlkioDeviceReadBps: unrestricted,
  BlkioDeviceWriteBps: unrestricted,
  BlkioDeviceReadIOps: unrestricted,
  BlkioDeviceWriteIOps: unrestricted,
  CpuPeriod: unrestricted,
  CpuQuota: unrestricted,
  CpuRealtimePeriod: unrestricted,
  CpuRealtimeRuntime: unrestricted,
  CpusetCpus: unrestricted,
  CpusetMems: unrestricted,
  Devices: mustBeEmpty,
  DeviceCgroupRules: mustBeEmpty,
  DeviceRequests: mustBeEmpty,
  MemoryReservation: unrestricted,
  MemorySwap: unrestricted,
  MemorySwappiness: unrestricted,
  OomKillDisable: unrestricted,
  PidsLimit: unrestricted,
  Ulimits: unrestricted,
  CpuCount: unrestricted,
  CpuPercent: unrestricted,
  IOMaximumIOps: unrestricted,
  IOMaximumBandwidth: unrestricted,
};
