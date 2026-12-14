import type { DockerRoutePolicy } from "./docker-route-policy.ts";

/**
 * The registry of every reviewed Docker route policy. It stays empty until the route-policy tasks
 * add their arrays; the request policy is default-deny until then.
 */
export const dockerRoutePolicies: readonly DockerRoutePolicy[] = [];
