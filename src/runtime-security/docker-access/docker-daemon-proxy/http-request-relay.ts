import type { IncomingMessage, ServerResponse } from "node:http";
import { describeError } from "../../error-description.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import { DaemonReplyTooLargeError, readBody } from "../docker-daemon-client.ts";
import { isDeny } from "../request-policy/docker-policy-decision.ts";
import { matchDockerRoute } from "../request-policy/docker-request-policy.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DockerRequestBody,
} from "../request-policy/docker-route-policy.ts";
import {
  daemonReplyBodyText,
  parseDaemonReplyBody,
  type DaemonReplyBody,
} from "./daemon-reply-body.ts";
import type { DockerProxyContext } from "./docker-proxy-context.ts";
import {
  decideRequest,
  forwardTarget,
  forwardedBodyText,
  type ForwardedDockerRequest,
} from "./docker-request-decision.ts";
import { hideVolume, relayHidingVolume, volumeToHide } from "./docker-workspace-mount-replies.ts";
import { BUFFERED_RESPONSE_LIMIT_BYTES, readStrictJsonBodyBytes } from "./proxy-body.ts";
import { daemonReplyHeaders, forwardRequestHeaders } from "./proxy-headers.ts";
import {
  deniedReply,
  oversizedBodyReply,
  oversizedDaemonReplyReply,
  sendErrorReply,
  unreachableReply,
} from "./proxy-error-reply.ts";
import { provisionDockerBuilderOnInspectOrList } from "./provision-docker-builder-on-request.ts";

/**
 * Relays one plain HTTP Docker request through the request policy and the daemon: reads the body
 * by its route's kind, forwards an allowed request, and relays or shapes the daemon's reply.
 */

/** Relays one plain HTTP Docker request through the request policy and the daemon. */
export async function relayHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: DockerProxyContext,
): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const matched = matchDockerRoute(method, url.pathname);
  if (isDeny(matched)) {
    req.resume();
    return sendErrorReply(res, deniedReply(matched));
  }
  const builderFailure = await provisionDockerBuilderOnInspectOrList(matched, context);
  if (builderFailure !== null) {
    req.resume();
    return sendErrorReply(res, builderFailure);
  }
  const bodyKind = matched.policy.requestBody.kind;
  const body = await readRequestBody(req, bodyKind);
  if (body.oversized) return sendErrorReply(res, oversizedBodyReply());
  const forwardOrError = await decideRequest(matched, url.searchParams, body.text, context);
  if (forwardOrError.kind === "forward") {
    return forwardRequest(req, res, forwardOrError, bodyKind, context);
  }
  if (bodyKind === "stream") req.resume();
  sendErrorReply(res, forwardOrError);
}

/** Sends the failure reply for a request whose relay failed; destroys the response after headers. */
export function failRequest(
  res: ServerResponse,
  context: DockerProxyContext,
  error: unknown,
): void {
  const reason = describeError(error);
  context.logger.warn(`nono-paseo: Docker daemon proxy request failed: ${reason}`);
  if (res.headersSent) res.destroy();
  else if (error instanceof DaemonReplyTooLargeError) {
    sendErrorReply(res, oversizedDaemonReplyReply(error.limitBytes));
  } else sendErrorReply(res, unreachableReply(context.daemon.socketPath, context.logger, reason));
}

/** Reads a request body by its route's kind; `null` text means no JSON body will be forwarded. */
async function readRequestBody(
  req: IncomingMessage,
  bodyKind: DockerRequestBody["kind"],
): Promise<{ readonly oversized: boolean; readonly text: string | null }> {
  if (bodyKind !== "json") {
    if (bodyKind === "none") req.resume();
    return { oversized: false, text: null };
  }
  const bodyText = await readStrictJsonBody(req);
  if (bodyText === null) return { oversized: true, text: null };
  return { oversized: false, text: bodyText === "" ? null : bodyText };
}

/** Reads a strict-JSON request body; `null` when it exceeds the limit (the rest is drained, not kept). */
async function readStrictJsonBody(req: IncomingMessage): Promise<string | null> {
  const body = await readStrictJsonBodyBytes(req);
  return body === null ? null : body.toString("utf8");
}

/**
 * Sends an allowed request to the daemon.
 *
 * The body is re-serialised from what the Docker request policy checked, so the daemon receives
 * exactly the request the policy allowed. A stream body is piped instead: build contexts and
 * archives are not JSON and the policy does not inspect them.
 */
function forwardRequest(
  req: IncomingMessage,
  res: ServerResponse,
  inFlight: ForwardedDockerRequest,
  bodyKind: DockerRequestBody["kind"],
  context: DockerProxyContext,
): void {
  const body = forwardedBodyText(inFlight.allowed.request);
  const daemonRequest = context.daemon.forward({
    method: req.method ?? "GET",
    path: forwardTarget(inFlight.allowed.request),
    headers: forwardRequestHeaders(req.headers, body, {
      upgrade: false,
      streamBody: bodyKind === "stream",
    }),
  });
  let clientLeft = false;
  const failUnlessClientLeft = (error: unknown): void => {
    if (clientLeft || res.destroyed || res.writableEnded) return;
    failRequest(res, context, error);
  };
  // When `res` closes, `daemonResponse.pipe(res)` only detaches the daemon reply from it; it does
  // not destroy the daemon reply or request, so the daemon connection (for example a followed log
  // or event stream) stays open. A client that leaves before the reply finishes therefore has the
  // daemon request destroyed explicitly.
  res.on("close", () => {
    if (res.writableFinished) return;
    clientLeft = true;
    daemonRequest.destroy();
  });
  daemonRequest.on("error", failUnlessClientLeft);
  daemonRequest.on("response", (daemonResponse) => {
    relayDaemonReply(daemonResponse, res, inFlight, context).catch(failUnlessClientLeft);
  });
  if (body !== null) daemonRequest.end(body);
  else if (bodyKind === "stream") req.pipe(daemonRequest);
  else daemonRequest.end();
}

/**
 * Buffered routes are saved and handled before the reply; others are piped.
 *
 * A route is buffered when its `daemonResponse` shapes the body or records object changes.
 */
async function relayDaemonReply(
  daemonResponse: IncomingMessage,
  res: ServerResponse,
  inFlight: ForwardedDockerRequest,
  context: DockerProxyContext,
): Promise<void> {
  const status = daemonResponse.statusCode ?? 502;
  const handling = inFlight.request.routeMatch.policy.daemonResponse;
  const responseContext = daemonResponseContext(inFlight);
  const headers = daemonReplyHeaders(daemonResponse.headers, handling, responseContext);
  const routeName = inFlight.request.routeMatch.policy.route.name;
  const volume = volumeToHide(routeName, status, context);
  if (handling?.body === undefined && handling?.changes === undefined) {
    if (volume !== null) {
      return relayHidingVolume(daemonResponse, res, { status, headers }, (body) =>
        hideVolume(body, routeName, volume, context),
      );
    }
    res.writeHead(status, headers);
    // A held response (for example `POST /containers/{id}/wait`) sends its headers long before its
    // body; without flushing, Node holds them until the first body chunk and the client deadlocks.
    res.flushHeaders();
    daemonResponse.pipe(res);
    return;
  }
  const text = await readReplyBody(daemonResponse, status, inFlight, context);
  const received = parseDaemonReplyBody(text);
  const json = received.kind === "json" ? received.json : null;
  await applyReplyObjectChanges(status, text, json, inFlight, context);
  const shaped: DaemonReplyBody =
    received.kind === "text" || handling?.body === undefined
      ? received
      : { kind: "json", json: handling.body(json, context.objects.snapshot(), responseContext) };
  const shown = volume === null ? shaped : await hideVolume(shaped, routeName, volume, context);
  const body = daemonReplyBodyText(shown);
  res.writeHead(status, { ...headers, "content-length": Buffer.byteLength(body, "utf8") });
  res.end(body);
}

function daemonResponseContext(inFlight: ForwardedDockerRequest): DaemonResponseContext {
  return {
    request: inFlight.request,
    dockerObjects: inFlight.resolved,
    daemonApiVersion: inFlight.daemonApiVersion,
    reservedVolumeNames: inFlight.reservedVolumeNames,
  };
}

/**
 * Reads a buffered reply. When a 2xx reply on a route with object changes cannot be read, it
 * records every change that does not need the reply before leaving a warning and reporting the
 * failure.
 */
async function readReplyBody(
  daemonResponse: IncomingMessage,
  status: number,
  inFlight: ForwardedDockerRequest,
  context: DockerProxyContext,
): Promise<string> {
  try {
    return await readBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES);
  } catch (error: unknown) {
    const changes = inFlight.request.routeMatch.policy.daemonResponse?.changes;
    if (status >= 200 && status < 300 && changes !== undefined) {
      await applyObjectChanges(changes(null, daemonResponseContext(inFlight)), context.objects);
      context.logger.warn(
        `nono-paseo: ${inFlight.request.routeMatch.policy.route.name} succeeded (status ${status}) but its reply could not be read (${describeError(error)}); an object it created may not be recorded`,
      );
    }
    throw error;
  }
}

/** Applies a 2xx reply's object changes, warning when a non-empty reply was not JSON. */
async function applyReplyObjectChanges(
  status: number,
  text: string,
  json: unknown,
  inFlight: ForwardedDockerRequest,
  context: DockerProxyContext,
): Promise<void> {
  const changes = inFlight.request.routeMatch.policy.daemonResponse?.changes;
  if (status < 200 || status >= 300 || changes === undefined) return;
  if (json === null && text !== "") {
    context.logger.warn(
      `nono-paseo: ${inFlight.request.routeMatch.policy.route.name} succeeded (status ${status}) but its reply was not JSON; an object it created may not be recorded`,
    );
  }
  await applyObjectChanges(changes(json, daemonResponseContext(inFlight)), context.objects);
}

/** Applies every object change in order; each change is saved before the next one starts. */
async function applyObjectChanges(
  changes: readonly AgentDockerObjectChange[],
  objects: AgentDockerObjects,
): Promise<void> {
  for (const change of changes) {
    if (change.change === "created") await objects.add(change.object);
    else await objects.remove(change.object);
  }
}
