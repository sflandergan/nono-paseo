import { allow, badRequest, deny, unreviewedParameter, type ReferenceSet, type RouteRule } from "./decisions.ts";
import { parseNetworkId } from "./docker-object-id.ts";
import { checkFields, stringValue, type FieldRules } from "./field-rules.ts";

const REGISTRY_LOGIN_FIELDS: FieldRules = {
  username: stringValue,
  password: stringValue,
  auth: stringValue,
  email: stringValue,
  serveraddress: stringValue,
  identitytoken: stringValue,
  registrytoken: stringValue,
};

/** Build network modes that name no network to look up. */
const BUILD_MODES_WITHOUT_LOOKUP = ["", "default", "bridge", "none"];

/** Allows the request unchanged apart from version and full IDs. */
export const allowAsRequested: RouteRule = (request, context) => allow(request, context);

export const decideRegistryLogin: RouteRule = (request, context) => {
  if (request.body === null) return badRequest("a registry login needs a JSON body");
  const problem = checkFields(request.body, REGISTRY_LOGIN_FIELDS, "registry login", context.resources);
  return problem === null ? allow(request, context, { body: request.body }) : deny(problem);
};

export const decideImagePull: RouteRule = (request, context) => {
  const problem = unreviewedParameter(request.query, ["fromImage", "tag", "platform"]);
  if (problem !== null) return deny(problem);
  if (!request.query.get("fromImage")) return deny("image pull requires a fromImage parameter");
  return allow(request, context);
};

export const decideImageTag = parametersOnly(["repo", "tag"]);
export const decideImageRemove = parametersOnly(["force", "noprune", "platforms"]);
export const decideImageLoad = parametersOnly(["quiet", "platform"]);
export const decideImageSave = parametersOnly(["names", "platform"]);

/** The network a legacy build's `networkmode` names, when it needs a lookup. */
export function buildReferences(query: URLSearchParams): ReferenceSet {
  const mode = query.get("networkmode") ?? "";
  const needsLookup = !BUILD_MODES_WITHOUT_LOOKUP.includes(mode) && mode !== "host" && !mode.startsWith("container:");
  return { containers: [], networks: needsLookup ? [mode] : [], execs: [] };
}

/**
 * Decides a legacy build. The legacy builder cannot mount host paths, so only options that reach
 * past the sandbox's network are refused: a remote context (the daemon would fetch it) and the
 * host network or another container's network. A named network must be the agent's and is
 * forwarded by full ID.
 */
export const decideBuild: RouteRule = (request, context) => {
  const remote = request.query.get("remote");
  if (remote !== null && remote !== "") {
    return deny("builds with a remote context are not allowed; send the build context from the client");
  }
  const mode = request.query.get("networkmode") ?? "";
  if (BUILD_MODES_WITHOUT_LOOKUP.includes(mode)) return allow(request, context);
  if (mode === "host" || mode.startsWith("container:")) return deny(`builds with networkmode=${mode} are not allowed`);
  const network = context.resolved.network(mode);
  const networkId = parseNetworkId(network?.id);
  if (networkId === null || !context.resources.hasNetwork(networkId)) {
    return deny(`network "${mode}" does not belong to this agent`);
  }
  const query = new URLSearchParams(request.query);
  query.set("networkmode", networkId);
  return allow(request, context, { query });
};

function parametersOnly(allowed: readonly string[]): RouteRule {
  return (request, context) => {
    const problem = unreviewedParameter(request.query, allowed);
    return problem === null ? allow(request, context) : deny(problem);
  };
}
