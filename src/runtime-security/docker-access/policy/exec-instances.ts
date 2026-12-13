import {
  anyValue,
  checkAllowedFields,
  mustBeEmpty,
  unreviewedParameter,
  type AllowedFieldTable,
} from "../allowed-fields.ts";
import type { AgentDockerObjectsView, DockerRequestReading, RouteRule } from "../docker-request-policy.ts";
import type { ResolvedDockerObjects } from "../docker-object-resolution.ts";
import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import { containerOwnershipDenial } from "./containers.ts";

const EXEC_CREATE_FIELDS: AllowedFieldTable = {
  AttachStdin: anyValue,
  AttachStdout: anyValue,
  AttachStderr: anyValue,
  ConsoleSize: anyValue,
  DetachKeys: anyValue,
  Tty: anyValue,
  Env: anyValue,
  Cmd: anyValue,
  User: anyValue,
  WorkingDir: anyValue,
  Privileged: mustBeEmpty,
};

const EXEC_START_FIELDS: AllowedFieldTable = { Detach: anyValue, Tty: anyValue, ConsoleSize: anyValue };

/** Allows an exec create in one of the agent's containers after field review. */
export const decideExecCreate: RouteRule = (reading, objects, resolved) => {
  const ownership = containerOwnershipDenial(reading, objects, resolved);
  if (ownership !== null) return deny(ownership, "forbidden");
  if (reading.body === null) return deny("an exec create needs a JSON body", "malformed");
  const denial =
    unreviewedParameter(reading.query, []) ??
    checkAllowedFields(reading.body, EXEC_CREATE_FIELDS, "exec create", objects);
  return denial === null ? allow(reading, resolved, { body: reading.body }) : deny(denial, "forbidden");
};

/** Starts an exec instance in one of the agent's containers after field review. */
export const decideExecStart: RouteRule = (reading, objects, resolved) => {
  const denial = execDenial(reading, objects, resolved);
  return denial ?? reviewedBody(reading, objects, resolved, EXEC_START_FIELDS, "exec start");
};

/** Inspect and resize of an exec instance in one of the agent's containers. */
export const decideExecOperation: RouteRule = (reading, objects, resolved) => {
  const denial = execDenial(reading, objects, resolved);
  return denial ?? allow(reading, resolved);
};

/**
 * A denial unless the daemon reports that the exec instance runs in one of the agent's containers,
 * or `null` when it does.
 */
function execDenial(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
): DockerPolicyDecision | null {
  const reference = reading.route.reference;
  if (reference === null || reference.type !== "exec") {
    return deny("an exec request needs an exec instance ID", "malformed");
  }
  const containerId = resolved.containerOfExec(reference.value);
  if (containerId === null) return deny(`no such exec instance: ${reference.value}`, "not-found");
  return objects.hasContainer(containerId)
    ? null
    : deny(`exec instance ${reference.value} runs in a container that does not belong to this agent`, "forbidden");
}

function reviewedBody(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
  fields: AllowedFieldTable,
  label: string,
): DockerPolicyDecision {
  if (reading.body === null) return deny(`a ${label} needs a JSON body`, "malformed");
  const denial = checkAllowedFields(reading.body, fields, label, objects);
  return denial === null ? allow(reading, resolved, { body: reading.body }) : deny(denial, "forbidden");
}
