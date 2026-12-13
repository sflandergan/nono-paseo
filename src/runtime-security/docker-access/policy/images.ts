import {
  checkAllowedFields,
  stringValue,
  unreviewedParameter,
  type AllowedFieldTable,
} from "../allowed-fields.ts";
import { networkReference } from "../docker-object-reference.ts";
import { NO_REFERENCES, type ReferenceSet } from "../docker-object-resolution.ts";
import { allow, deny, onlyQueryParameters } from "../docker-policy-decision.ts";
import type { RouteRule } from "../docker-request-policy.ts";
import { CONTAINER_MODE_PREFIX } from "./containers.ts";
import {
  isBuildNetworkModeWithoutLookup,
  isHostNetwork,
  ownedNetworkId,
} from "./networks.ts";

const REGISTRY_LOGIN_FIELDS: AllowedFieldTable = {
  username: stringValue,
  password: stringValue,
  auth: stringValue,
  email: stringValue,
  serveraddress: stringValue,
  identitytoken: stringValue,
  registrytoken: stringValue,
};

/** Allows a registry login after field review. */
export const decideRegistryLogin: RouteRule = (reading, objects, resolved) => {
  if (reading.body === null) return deny("a registry login needs a JSON body", "malformed");
  const denial = checkAllowedFields(reading.body, REGISTRY_LOGIN_FIELDS, "registry login", objects);
  return denial === null ? allow(reading, resolved, { body: reading.body }) : deny(denial, "forbidden");
};

/** Pulling needs an image name; only the reviewed pull parameters may accompany it. */
export const decideImagePull: RouteRule = (reading, _objects, resolved) => {
  const denial = unreviewedParameter(reading.query, ["fromImage", "tag", "platform"]);
  if (denial !== null) return deny(denial, "forbidden");
  return reading.query.get("fromImage")
    ? allow(reading, resolved)
    : deny("image pull requires a fromImage parameter", "forbidden");
};

/** Tagging an image needs only the repository and tag parameters. */
export const decideImageTag = onlyQueryParameters(["repo", "tag"]);
/** Removing an image needs only the reviewed removal parameters. */
export const decideImageRemove = onlyQueryParameters(["force", "noprune", "platforms"]);
/** Loading an image needs only the reviewed load parameters. */
export const decideImageLoad = onlyQueryParameters(["quiet", "platform"]);
/** Saving an image needs only the reviewed save parameters. */
export const decideImageSave = onlyQueryParameters(["names", "platform"]);

/** The network a legacy build's `networkmode` names, when it needs a lookup. */
export function buildReferences(query: URLSearchParams): ReferenceSet {
  const mode = query.get("networkmode") ?? "";
  if (isBuildNetworkModeWithoutLookup(mode) || isHostNetwork(mode) || mode.startsWith(CONTAINER_MODE_PREFIX)) {
    return NO_REFERENCES;
  }
  const reference = networkReference(mode);
  return reference === null ? NO_REFERENCES : { containers: [], networks: [reference], execs: [] };
}

/**
 * Decides a legacy build. The legacy builder cannot mount host paths, so only options that reach
 * past the sandbox's network are refused: a remote context (the daemon would fetch it) and the
 * host network or another container's network. A named network must be the agent's and is
 * forwarded by full ID.
 */
export const decideBuild: RouteRule = (reading, objects, resolved) => {
  const remote = reading.query.get("remote");
  if (remote !== null && remote !== "") {
    return deny("builds with a remote context are not allowed; send the build context from the client", "forbidden");
  }
  const mode = reading.query.get("networkmode") ?? "";
  if (isHostNetwork(mode) || mode.startsWith(CONTAINER_MODE_PREFIX)) {
    return deny(`builds with networkmode=${mode} are not allowed`, "forbidden");
  }
  if (isBuildNetworkModeWithoutLookup(mode)) return allow(reading, resolved);
  const networkId = ownedNetworkId(mode, objects, resolved);
  if (networkId === null) return deny(`network "${mode}" does not belong to this agent`, "forbidden");
  const query = new URLSearchParams(reading.query);
  query.set("networkmode", networkId);
  return allow(reading, resolved, { query });
};
