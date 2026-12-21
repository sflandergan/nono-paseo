import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { AgentDockerBuilder } from "../docker-builder/docker-builders.ts";
import type { DockerAccessLogger } from "../docker-access-logger.ts";
import type { DockerApiVersion } from "../docker-api-version.ts";
import type { DockerApiVersionLookup, DockerDaemonClient } from "../docker-daemon-client.ts";
import { resolveDockerObjectReferences } from "../docker-object-resolution.ts";
import {
  isDeny,
  type Allow,
  type DockerRequestToForward,
} from "../request-policy/docker-policy-decision.ts";
import { judgeDockerRequest, readDockerRequest } from "../request-policy/docker-request-policy.ts";
import type { DockerRequest, DockerRouteMatch } from "../request-policy/docker-route-policy.ts";
import type { ResolvedDockerObjects } from "../request-policy/resolved-docker-objects.ts";
import type { VolumeName } from "../volume-name.ts";
import {
  daemonLookupErrorReply,
  deniedReply,
  unreachableReply,
  type ProxyErrorReply,
} from "./proxy-error-reply.ts";

/**
 * Decides what the Docker daemon proxy does with one matched Docker request: reads it, looks up the
 * daemon's API version, resolves its references, judges it, and reserves anonymous volume names.
 * Derives the daemon target path and body text for an allowed request.
 */

/** The daemon, agent objects, logger, and cached API version of one running Docker daemon proxy. */
export interface DockerProxyContext {
  readonly daemon: DockerDaemonClient;
  readonly objects: AgentDockerObjects;
  /** The agent's Docker builder: provisioned on its inspect or on a container list, and busy while an exec stream into it is open. */
  readonly dockerBuilder: AgentDockerBuilder;
  readonly logger: DockerAccessLogger;
  /** The daemon's API version once a lookup succeeds; `null` retries it on the next request. */
  knownApiVersion: DockerApiVersion | null;
}

/** An allowed request in flight to the daemon, with what its route's response handling inspects. */
export interface ForwardedDockerRequest {
  readonly kind: "forward";
  /** The allowed request the proxy forwards; its body already carries generated volume names. */
  readonly allowed: Allow;
  readonly request: DockerRequest;
  readonly resolved: ResolvedDockerObjects;
  readonly daemonApiVersion: DockerApiVersion;
  readonly reservedVolumeNames: readonly VolumeName[];
}

/**
 * Reads the request before contacting the daemon, so an invalid request is refused on its own
 * merits; then reads the daemon version, resolves references, and judges the request. An allowed
 * request is returned with its anonymous volume names reserved, and anything else is the proxy's
 * error reply.
 */
export async function decideRequest(
  matched: DockerRouteMatch,
  query: URLSearchParams,
  bodyText: string | null,
  context: DockerProxyContext,
): Promise<ForwardedDockerRequest | ProxyErrorReply> {
  const request = readDockerRequest(matched, { query, bodyText });
  if (isDeny(request)) return deniedReply(request);
  const versionLookup = await daemonApiVersionOf(context);
  if (versionLookup.version === null) {
    return unreachableReply(context.daemon.socketPath, context.logger, versionLookup.reason);
  }
  const daemonApiVersion = versionLookup.version;
  const resolution = await resolveDockerObjectReferences(context.daemon, request.references);
  if (resolution.kind === "unreachable") {
    return unreachableReply(context.daemon.socketPath, context.logger, resolution.reason);
  }
  if (resolution.kind === "daemon-error") {
    return daemonLookupErrorReply(resolution, context.logger);
  }
  const judged = judgeDockerRequest(
    request,
    context.objects.snapshot(),
    resolution.resolved,
    daemonApiVersion,
  );
  if (isDeny(judged)) return deniedReply(judged);
  const completed = reserveAnonymousVolumeNames(judged, context.objects);
  return {
    kind: "forward",
    allowed: completed.allowed,
    request,
    resolved: resolution.resolved,
    daemonApiVersion,
    reservedVolumeNames: completed.reservedVolumeNames,
  };
}

/** The body text to forward; the policy fills generated volume names before this point. */
export function forwardedBodyText(request: DockerRequestToForward): string | null {
  if (request.body === null) return null;
  if (typeof request.body === "string") return request.body;
  throw new Error("A Docker request body still awaits generated anonymous volume names.");
}

/** The daemon path with the request's forwarded query attached. */
export function forwardTarget(request: DockerRequestToForward): string {
  const query = request.query.toString();
  return query === "" ? request.path : `${request.path}?${query}`;
}

/** Reads the daemon's API version once; a failed lookup is retried by the next request. */
async function daemonApiVersionOf(context: DockerProxyContext): Promise<DockerApiVersionLookup> {
  if (context.knownApiVersion !== null) {
    return { version: context.knownApiVersion, reason: null };
  }
  const lookup = await context.daemon.newestApiVersion();
  if (lookup.version !== null) context.knownApiVersion = lookup.version;
  return lookup;
}

/** Reserves the anonymous volume names the allowed body needs and completes the body. */
function reserveAnonymousVolumeNames(
  allowed: Allow,
  objects: AgentDockerObjects,
): { readonly allowed: Allow; readonly reservedVolumeNames: readonly VolumeName[] } {
  const body = allowed.request.body;
  if (body === null || typeof body === "string") {
    return { allowed, reservedVolumeNames: [] };
  }
  const reservedVolumeNames: VolumeName[] = [];
  const completedBody = body.complete(() => {
    const name = objects.reserveAnonymousVolumeName();
    reservedVolumeNames.push(name);
    return name;
  });
  return {
    allowed: {
      ...allowed,
      request: { ...allowed.request, body: completedBody },
    },
    reservedVolumeNames,
  };
}
