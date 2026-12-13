import { isJsonObject } from "./checked-json.ts";
import type { AgentResourceView } from "./decisions.ts";

/** The fields of another container's listing row the agent may see. */
const VISIBLE_FIELDS_OF_OTHER_CONTAINERS = ["Id", "Names", "Image", "State", "Status", "Ports"];

/** The daemon's predefined networks, listed for every agent; user networks cannot take these names. */
const LISTED_PREDEFINED_NETWORKS = ["bridge", "host", "none"];

/** `GET /containers/json`: the agent's rows whole, other rows reduced to name, image, state, and ports. */
export function filterContainerList(body: unknown, resources: AgentResourceView): unknown {
  if (!Array.isArray(body)) return body;
  return body.map((row) => (isJsonObject(row) && resources.hasContainer(String(row["Id"])) ? row : visiblePart(row)));
}

/** `GET /networks`: the agent's networks and the predefined networks, each showing only the agent's containers. */
export function filterNetworkList(body: unknown, resources: AgentResourceView): unknown {
  if (!Array.isArray(body)) return body;
  return body
    .filter(
      (row) =>
        isJsonObject(row) &&
        (resources.hasNetwork(String(row["Id"])) || LISTED_PREDEFINED_NETWORKS.includes(String(row["Name"]))),
    )
    .map((row) => filterNetworkInspect(row, resources));
}

/** `GET /volumes`: only the agent's volumes. */
export function filterVolumeList(body: unknown, resources: AgentResourceView): unknown {
  if (!isJsonObject(body) || !Array.isArray(body["Volumes"])) return body;
  const volumes = body["Volumes"].filter((row) => isJsonObject(row) && resources.hasVolume(String(row["Name"])));
  return { ...body, Volumes: volumes };
}

/** `GET /networks/{id}`: the attached-container map reduced to the agent's containers. */
export function filterNetworkInspect(body: unknown, resources: AgentResourceView): unknown {
  if (!isJsonObject(body) || !isJsonObject(body["Containers"])) return body;
  const containers = Object.entries(body["Containers"]).filter(([id]) => resources.hasContainer(id));
  return { ...body, Containers: Object.fromEntries(containers) };
}

function visiblePart(row: unknown): Record<string, unknown> {
  if (!isJsonObject(row)) return {};
  return Object.fromEntries(
    VISIBLE_FIELDS_OF_OTHER_CONTAINERS.filter((field) => Object.hasOwn(row, field)).map((field) => [field, row[field]]),
  );
}
