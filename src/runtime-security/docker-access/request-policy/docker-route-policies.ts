import type { DockerRoutePolicy } from "./docker-route-policy.ts";
import { daemonRoutePolicies } from "./route-policies/daemon-route-policies.ts";
import { imageRoutePolicies } from "./route-policies/image-route-policies.ts";
import { networkRoutePolicies } from "./route-policies/network-route-policies.ts";
import { volumeRoutePolicies } from "./route-policies/volume-route-policies.ts";

/**
 * The registry of every reviewed Docker route policy. The request policy is default-deny, so a
 * route is allowed only when it appears here.
 */
export const dockerRoutePolicies: readonly DockerRoutePolicy[] = [
  ...daemonRoutePolicies,
  ...imageRoutePolicies,
  ...volumeRoutePolicies,
  ...networkRoutePolicies,
];
