import type { AgentDockerObjectsSnapshot } from "../../agent-docker-objects.ts";
import type { ExecId } from "../../docker-object-id.ts";
import type { ContainerReference } from "../../docker-object-reference.ts";
import {
  denyUnlessAgentContainer,
  denyUnlessExecInAgentContainer,
} from "../agent-docker-object-checks.ts";
import { mustBeEmpty, unrestricted } from "../docker-field-policy-combinators.ts";
import type { DockerFieldPolicies } from "../docker-field-policy.ts";
import { allow, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import type {
  DockerRouteMatch,
  DockerRoutePolicy,
  ReviewedDockerRequest,
} from "../docker-route-policy.ts";
import type { ResolvedDockerObjects } from "../resolved-docker-objects.ts";

/**
 * Route policies for exec instances.
 */

const execCreateFields: DockerFieldPolicies = {
  AttachStdin: unrestricted,
  AttachStdout: unrestricted,
  AttachStderr: unrestricted,
  ConsoleSize: unrestricted,
  DetachKeys: unrestricted,
  Tty: unrestricted,
  Env: unrestricted,
  Cmd: unrestricted,
  User: unrestricted,
  WorkingDir: unrestricted,
  Privileged: mustBeEmpty,
};

const execStartFields: DockerFieldPolicies = {
  Detach: unrestricted,
  Tty: unrestricted,
  ConsoleSize: unrestricted,
};

export const execRoutePolicies: readonly DockerRoutePolicy[] = [
  {
    route: { name: "exec-create", methods: ["POST"], path: "/containers/{container}/exec" },
    queryParameters: {},
    requestBody: { kind: "json", fields: execCreateFields },
    decide: decideExecCreate,
  },
  {
    route: { name: "exec-start", methods: ["POST"], path: "/exec/{exec}/start" },
    queryParameters: {},
    requestBody: { kind: "json", fields: execStartFields },
    upgrade: true,
    decide: decideExecOperation,
  },
  {
    route: { name: "exec-resize", methods: ["POST"], path: "/exec/{exec}/resize" },
    queryParameters: { h: unrestricted, w: unrestricted },
    requestBody: { kind: "none" },
    decide: decideExecOperation,
  },
  {
    route: { name: "exec-inspect", methods: ["GET"], path: "/exec/{exec}/json" },
    queryParameters: {},
    requestBody: { kind: "none" },
    decide: decideExecOperation,
  },
];

/** Allows an exec create in the agent's own container only. */
function decideExecCreate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessAgentContainer(containerReferenceInPath(request), agent, dockerObjects);
  return denial ?? allow(request.forward);
}

/** Allows start, resize, or inspect of an exec instance that runs in the agent's container. */
function decideExecOperation(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessExecInAgentContainer(execIdInPath(request), agent, dockerObjects);
  return denial ?? allow(request.forward);
}

/**
 * The container reference in an exec create's path. Throws when the route matched a path that
 * names no container, which the route policy's path template rules out.
 */
function containerReferenceInPath(request: {
  readonly routeMatch: DockerRouteMatch;
}): ContainerReference {
  const object = request.routeMatch.target;
  if (object?.kind !== "container") {
    throw new Error("An exec create's path must name a container.");
  }
  return object.reference;
}

/**
 * The exec instance ID in an exec route's path. Throws when the route matched a path that names no
 * exec instance, which the route policy's path template rules out.
 */
function execIdInPath(request: { readonly routeMatch: DockerRouteMatch }): ExecId {
  const object = request.routeMatch.target;
  if (object?.kind !== "exec") {
    throw new Error("An exec route's path must name an exec instance.");
  }
  return object.execId;
}
