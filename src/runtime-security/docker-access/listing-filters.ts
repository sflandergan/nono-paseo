import { isJsonObject } from "./checked-json.ts";
import type { AgentDockerObjectsView } from "./decisions.ts";
import { parseContainerId, parseNetworkId } from "./docker-object-id.ts";
import { parseVolumeName } from "./volume-name.ts";

/** The fields of another container's listing row the agent may see. */
const VISIBLE_FIELDS_OF_OTHER_CONTAINERS = ["Id", "Names", "Image", "State", "Status", "Ports"];

/** The daemon's predefined networks, listed for every agent; user networks cannot take these names. */
const LISTED_PREDEFINED_NETWORKS = ["bridge", "host", "none"];

/** `GET /containers/json`: the agent's rows whole, other rows reduced to name, image, state, and ports. */
export function filterContainerList(body: unknown, resources: AgentDockerObjectsView): unknown {
  if (!Array.isArray(body)) return body;
  return body.map((row) => (isJsonObject(row) && isAgentContainer(row["Id"], resources) ? row : visiblePart(row)));
}

function isAgentContainer(value: unknown, resources: AgentDockerObjectsView): boolean {
  const id = parseContainerId(value);
  return id !== null && resources.hasContainer(id);
}

/** `GET /networks`: the agent's networks and the predefined networks, each showing only the agent's containers. */
export function filterNetworkList(body: unknown, resources: AgentDockerObjectsView): unknown {
  if (!Array.isArray(body)) return body;
  return body
    .filter(
      (row) =>
        isJsonObject(row) &&
        (isAgentNetwork(row["Id"], resources) || LISTED_PREDEFINED_NETWORKS.includes(String(row["Name"]))),
    )
    .map((row) => filterNetworkInspect(row, resources));
}

function isAgentNetwork(value: unknown, resources: AgentDockerObjectsView): boolean {
  const id = parseNetworkId(value);
  return id !== null && resources.hasNetwork(id);
}

/** `GET /volumes`: only the agent's volumes. */
export function filterVolumeList(body: unknown, resources: AgentDockerObjectsView): unknown {
  if (!isJsonObject(body) || !Array.isArray(body["Volumes"])) return body;
  const volumes = body["Volumes"].filter((row) => isJsonObject(row) && isAgentVolume(row["Name"], resources));
  return { ...body, Volumes: volumes };
}

function isAgentVolume(value: unknown, resources: AgentDockerObjectsView): boolean {
  const name = parseVolumeName(value);
  return name !== null && resources.hasVolume(name);
}

/** `GET /networks/{id}`: the attached-container map reduced to the agent's containers. */
export function filterNetworkInspect(body: unknown, resources: AgentDockerObjectsView): unknown {
  if (!isJsonObject(body) || !isJsonObject(body["Containers"])) return body;
  const containers = Object.entries(body["Containers"]).filter(([id]) => isAgentContainer(id, resources));
  return { ...body, Containers: Object.fromEntries(containers) };
}

function visiblePart(row: unknown): Record<string, unknown> {
  if (!isJsonObject(row)) return {};
  return Object.fromEntries(
    VISIBLE_FIELDS_OF_OTHER_CONTAINERS.filter((field) => Object.hasOwn(row, field)).map((field) => [field, row[field]]),
  );
}
