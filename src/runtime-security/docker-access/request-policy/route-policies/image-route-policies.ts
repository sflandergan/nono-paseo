import { networkReference, type NetworkReference } from "../../docker-object-reference.ts";
import { oneOf, text, unrestricted } from "../docker-field-policy-expressions.ts";
import type { DockerFieldPolicies, DockerFieldPolicy } from "../docker-field-policy.ts";
import {
  isDaemonDefaultNetworkMode,
  isHostNetwork,
  isSharedNetwork,
} from "../docker-network-modes.ts";
import { CONTAINER_MODE_PREFIX } from "../docker-namespace-modes.ts";
import { noDockerObjectReferences } from "../docker-object-references.ts";
import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import type { DockerRoutePolicy, ReviewedDockerRequest } from "../docker-route-policy.ts";

/**
 * Route policies for registry, image and build endpoints.
 */

const registryLoginFields: DockerFieldPolicies = {
  username: text,
  password: text,
  auth: text,
  email: text,
  serveraddress: text,
  identitytoken: text,
  registrytoken: text,
};

const imageBuildNetworkMode: DockerFieldPolicy = {
  references: (value) => {
    const reference = typeof value === "string" ? buildNetworkReference(value) : null;
    return reference === null
      ? noDockerObjectReferences
      : { ...noDockerObjectReferences, networks: [reference] };
  },
  review: (value, field, agent, dockerObjects) => {
    if (typeof value !== "string") return deny(`${field} must be a string`, "forbidden");
    if (isUnresolvedBuildNetworkMode(value)) return null;
    if (isHostNetwork(value) || value.startsWith(CONTAINER_MODE_PREFIX)) {
      return deny(`builds with networkmode=${value} are not allowed`, "forbidden");
    }
    const reference = networkReference(value);
    if (reference === null) return deny(`no such network: ${value}`, "not-found");
    const network = dockerObjects.network(reference);
    if (network === null) return deny(`no such network: ${value}`, "not-found");
    return agent.networks.has(network.id)
      ? null
      : deny(`network "${value}" does not belong to this agent`, "forbidden");
  },
  forward: (value, dockerObjects) => {
    if (typeof value !== "string") return value;
    const reference = buildNetworkReference(value);
    return reference === null ? value : (dockerObjects.network(reference)?.id ?? value);
  },
};

const imageBuildParameters: DockerFieldPolicies = {
  dockerfile: unrestricted,
  t: unrestricted,
  extrahosts: unrestricted,
  q: unrestricted,
  nocache: unrestricted,
  cachefrom: unrestricted,
  pull: unrestricted,
  rm: unrestricted,
  forcerm: unrestricted,
  memory: unrestricted,
  memswap: unrestricted,
  cpushares: unrestricted,
  cpusetcpus: unrestricted,
  cpuperiod: unrestricted,
  cpuquota: unrestricted,
  buildargs: unrestricted,
  shmsize: unrestricted,
  squash: unrestricted,
  labels: unrestricted,
  platform: unrestricted,
  target: unrestricted,
  networkmode: imageBuildNetworkMode,
  version: oneOf(["1"]),
};

export const imageRoutePolicies: readonly DockerRoutePolicy[] = [
  {
    route: { name: "registry-login", methods: ["POST"], path: "/auth" },
    queryParameters: {},
    requestBody: { kind: "json", fields: registryLoginFields },
  },
  {
    route: { name: "image-pull", methods: ["POST"], path: "/images/create" },
    queryParameters: { fromImage: unrestricted, tag: unrestricted, platform: unrestricted },
    requestBody: { kind: "none" },
    decide: decideImagePull,
  },
  {
    route: { name: "image-list", methods: ["GET"], path: "/images/json" },
    queryParameters: {
      all: unrestricted,
      filters: unrestricted,
      "shared-size": unrestricted,
      digests: unrestricted,
      manifests: unrestricted,
    },
    requestBody: { kind: "none" },
  },
  {
    route: { name: "image-inspect", methods: ["GET"], path: "/images/{image...}/json" },
    queryParameters: { manifests: unrestricted },
    requestBody: { kind: "none" },
  },
  {
    route: { name: "image-history", methods: ["GET"], path: "/images/{image...}/history" },
    queryParameters: { platform: unrestricted },
    requestBody: { kind: "none" },
  },
  {
    route: { name: "image-distribution", methods: ["GET"], path: "/distribution/{image...}/json" },
    queryParameters: {},
    requestBody: { kind: "none" },
  },
  {
    route: { name: "image-tag", methods: ["POST"], path: "/images/{image...}/tag" },
    queryParameters: { repo: unrestricted, tag: unrestricted },
    requestBody: { kind: "none" },
  },
  {
    route: { name: "image-remove", methods: ["DELETE"], path: "/images/{image...}" },
    queryParameters: { force: unrestricted, noprune: unrestricted, platforms: unrestricted },
    requestBody: { kind: "none" },
  },
  {
    route: { name: "image-load", methods: ["POST"], path: "/images/load" },
    queryParameters: { quiet: unrestricted, platform: unrestricted },
    requestBody: { kind: "stream" },
  },
  {
    route: { name: "image-save", methods: ["GET"], path: "/images/get" },
    queryParameters: { names: unrestricted, platform: unrestricted },
    requestBody: { kind: "none" },
  },
  {
    route: { name: "image-build", methods: ["POST"], path: "/build" },
    queryParameters: imageBuildParameters,
    requestBody: { kind: "stream" },
  },
];

/** A pull needs the image it names; only the reviewed pull parameters may accompany it. */
function decideImagePull(request: ReviewedDockerRequest): DockerPolicyDecision {
  const fromImage = request.query.get("fromImage");
  return fromImage === null || fromImage === ""
    ? deny("image pull requires a fromImage parameter", "forbidden")
    : allow(request.forward);
}

/** The network reference a build's `networkmode` names, when it needs the daemon's lookup. */
function buildNetworkReference(value: string): NetworkReference | null {
  return isUnresolvedBuildNetworkMode(value) ||
    isHostNetwork(value) ||
    value.startsWith(CONTAINER_MODE_PREFIX)
    ? null
    : networkReference(value);
}

/** True for the modes the legacy builder accepts without resolving a network. */
function isUnresolvedBuildNetworkMode(value: string): boolean {
  return isDaemonDefaultNetworkMode(value) || isSharedNetwork(value);
}
