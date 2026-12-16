import {
  listOf,
  mustBeEmpty,
  nestedFields,
  text,
  unrestricted,
} from "./docker-field-policy-expressions.ts";
import type { DockerFieldPolicies } from "./docker-field-policy.ts";
import { agentContainerReference } from "./docker-object-field-policies.ts";

/**
 * The reviewed endpoint settings of one network a container joins, shared by container create and
 * network connect. The ID fields are daemon output and must stay empty.
 */

export const networkEndpointFields: DockerFieldPolicies = {
  IPAMConfig: nestedFields({
    IPv4Address: text,
    IPv6Address: text,
    LinkLocalIPs: unrestricted,
  }),
  Links: listOf(agentContainerReference({ keepNameAsAlias: true })),
  Aliases: unrestricted,
  DriverOpts: mustBeEmpty,
  GwPriority: unrestricted,
  MacAddress: unrestricted,
  NetworkID: mustBeEmpty,
  EndpointID: mustBeEmpty,
  Gateway: unrestricted,
  IPAddress: unrestricted,
  IPPrefixLen: unrestricted,
  IPv6Gateway: unrestricted,
  GlobalIPv6Address: unrestricted,
  GlobalIPv6PrefixLen: unrestricted,
  DNSNames: unrestricted,
};
