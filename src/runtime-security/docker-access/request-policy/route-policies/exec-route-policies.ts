import type { AgentDockerObjectsSnapshot } from "../../agent-docker-objects.ts";
import {
  denyUnlessAgentContainer,
  denyUnlessExecInAgentContainer,
} from "../agent-docker-object-checks.ts";
import { mustBeEmpty, unrestricted } from "../docker-field-policy-expressions.ts";
import type { DockerFieldPolicies } from "../docker-field-policy.ts";
import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import { targetContainerReference, targetExecId } from "../docker-route-path.ts";
import type { DockerRoutePolicy, ReviewedDockerRequest } from "../docker-route-policy.ts";
import type { ResolvedDockerObjects } from "../resolved-docker-objects.ts";

/**
 * Route policies for exec instances.
 */

const DOCKER_BUILDER_EXEC_USER_REASON =
  "User must be empty when exec'ing into the Docker builder, which runs only as its default user; omit docker exec's --user/-u flag";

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

/**
 * Allows an exec create in the agent's own container only; an explicit `User` is refused when
 * the target is the agent's Docker builder, which runs only as its default user.
 */
function decideExecCreate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const target = targetContainerReference(request.routeMatch);
  const denial = denyUnlessAgentContainer(target, agent, dockerObjects);
  if (denial !== null) return denial;
  if (dockerObjects.containerId(target) === agent.dockerBuilder && hasExplicitUser(request.body)) {
    return deny(DOCKER_BUILDER_EXEC_USER_REASON, "forbidden");
  }
  return allow(request.forward);
}

/** True when the reviewed body has a `User` field whose value is a non-empty string. */
function hasExplicitUser(body: Readonly<Record<string, unknown>> | null): boolean {
  const user = body?.["User"];
  return typeof user === "string" && user !== "";
}

/** Allows start, resize, or inspect of an exec instance that runs in the agent's container. */
function decideExecOperation(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessExecInAgentContainer(
    targetExecId(request.routeMatch),
    agent,
    dockerObjects,
  );
  return denial ?? allow(request.forward);
}
