import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
import type { AgentDockerObjects } from "./agent-docker-objects.ts";
import { isJsonObject } from "./checked-json.ts";
import type { AllowedDecision, PreparedDockerRequest, ResolvedReferences } from "./decisions.ts";
import { olderDockerApiVersion, REVIEWED_DOCKER_API_VERSION, type DockerApiVersion } from "./docker-api-version.ts";
import { parseContainerId, parseExecId, parseNetworkId, type ContainerId } from "./docker-object-id.ts";
import { filterContainerList, filterNetworkInspect, filterNetworkList, filterVolumeList } from "./listing-filters.ts";
import type { RouteKind } from "./routes.ts";
import { parseVolumeName } from "./volume-name.ts";

/** Everything known about one allowed request while its response is handled. */
export interface Exchange {
  readonly prepared: PreparedDockerRequest;
  readonly decision: AllowedDecision;
  readonly resolved: ResolvedReferences;
  readonly resources: AgentDockerObjects;
  readonly daemonApiVersion: DockerApiVersion;
}

/** Headers that describe one connection and are never copied between connections. */
export const HOP_BY_HOP_HEADERS: readonly string[] = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

/** Routes whose response is read whole: to save, forget, filter, or cap the version. */
const BUFFERED_ROUTES: ReadonlySet<RouteKind> = new Set<RouteKind>([
  "version",
  "container-create",
  "exec-create",
  "network-create",
  "volume-create",
  "container-remove",
  "network-remove",
  "volume-remove",
  "container-list",
  "network-list",
  "network-inspect",
  "volume-list",
]);

export function isBufferedRoute(route: RouteKind): boolean {
  return BUFFERED_ROUTES.has(route);
}

/** The API version the proxy advertises: the daemon's, never above the reviewed version. */
export function advertisedApiVersion(daemonApiVersion: DockerApiVersion): DockerApiVersion {
  return olderDockerApiVersion(daemonApiVersion, REVIEWED_DOCKER_API_VERSION);
}

/** Response headers without hop-by-hop headers; a ping advertises the capped version and the legacy builder. */
export function responseHeaders(headers: IncomingHttpHeaders, exchange: Exchange): OutgoingHttpHeaders {
  const result: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_BY_HOP_HEADERS.includes(name)) result[name] = value;
  }
  if (exchange.decision.route === "ping") {
    result["api-version"] = advertisedApiVersion(exchange.daemonApiVersion);
    result["builder-version"] = "1";
  }
  return result;
}

/** After a 2xx response: adds created objects and removes removed ones. */
export async function saveExchange(exchange: Exchange, status: number, body: unknown): Promise<void> {
  if (status < 200 || status >= 300) return;
  const { resources } = exchange;
  const pathId = pathResourceId(exchange);
  switch (exchange.decision.route) {
    case "container-create":
      return saveCreatedContainer(exchange, parseContainerId(stringField(body, "Id")));
    case "exec-create": {
      const execId = parseExecId(stringField(body, "Id"));
      const containerId = parseContainerId(pathId);
      if (execId !== null && containerId !== null) resources.addExec(execId, containerId);
      return;
    }
    case "network-create":
      return ifPresent(parseNetworkId(stringField(body, "Id")), (id) => resources.add({ kind: "network", id }));
    case "volume-create":
      return ifPresent(parseVolumeName(stringField(body, "Name")), (name) =>
        resources.add({ kind: "volume", name }),
      );
    case "container-remove":
      return ifPresent(parseContainerId(pathId), (id) => resources.remove({ kind: "container", id }));
    case "network-remove":
      return ifPresent(parseNetworkId(pathId), (id) => resources.remove({ kind: "network", id }));
    case "volume-remove":
      return ifPresent(parseVolumeName(pathId), (name) => resources.remove({ kind: "volume", name }));
    default:
      return;
  }
}

/** The body to send back: listings filtered, `/version` capped, other bodies unchanged. */
export function responseBody(exchange: Exchange, body: unknown): unknown {
  const { resources } = exchange;
  switch (exchange.decision.route) {
    case "container-list":
      return filterContainerList(body, resources);
    case "network-list":
      return filterNetworkList(body, resources);
    case "network-inspect":
      return filterNetworkInspect(body, resources);
    case "volume-list":
      return filterVolumeList(body, resources);
    case "version":
      return isJsonObject(body) ? { ...body, ApiVersion: advertisedApiVersion(exchange.daemonApiVersion) } : body;
    default:
      return body;
  }
}

async function saveCreatedContainer(exchange: Exchange, id: ContainerId | null): Promise<void> {
  if (id === null) return;
  await exchange.resources.add({ kind: "container", id });
  for (const name of exchange.decision.anonymousVolumes) await exchange.resources.add({ kind: "volume", name });
}

/** The full ID (container, network) or name (volume) the request path names, or `null`. */
function pathResourceId(exchange: Exchange): string | null {
  const reference = exchange.prepared.route.reference;
  if (reference === null) return null;
  if (reference.type === "container") return exchange.resolved.containerId(reference.value);
  if (reference.type === "network") return exchange.resolved.network(reference.value)?.id ?? null;
  return reference.value;
}

async function ifPresent<T>(value: T | null, action: (value: T) => Promise<void>): Promise<void> {
  if (value !== null) await action(value);
}

function stringField(body: unknown, field: string): string | null {
  return isJsonObject(body) && typeof body[field] === "string" ? body[field] : null;
}
