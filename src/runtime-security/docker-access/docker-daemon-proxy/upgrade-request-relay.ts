import type { ClientRequest, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { describeError } from "../../error-description.ts";
import { readBody } from "../docker-daemon-client.ts";
import type { ContainerId } from "../docker-object-id.ts";
import { isDeny } from "../request-policy/docker-policy-decision.ts";
import { targetExecId } from "../request-policy/docker-route-path.ts";
import {
  matchDockerRoute,
  MAX_STRICT_JSON_BODY_BYTES,
} from "../request-policy/docker-request-policy.ts";
import type { DockerRouteMatch } from "../request-policy/docker-route-policy.ts";
import { daemonReplyBodyText, parseDaemonReplyBody } from "./daemon-reply-body.ts";
import type { DockerProxyContext } from "./docker-proxy-context.ts";
import {
  decideRequest,
  forwardTarget,
  forwardedBodyText,
  type ForwardedDockerRequest,
} from "./docker-request-decision.ts";
import { redactReplyBody } from "./docker-workspace-mount-replies.ts";
import { BUFFERED_RESPONSE_LIMIT_BYTES, readStrictJsonBodyBytes } from "./proxy-body.ts";
import { forwardRequestHeaders, rawResponseHead } from "./proxy-headers.ts";
import {
  deniedReply,
  oversizedBodyReply,
  writeRawErrorReply,
  type ProxyErrorReply,
} from "./proxy-error-reply.ts";

/**
 * Relays one Docker upgrade request through the request policy, joins the upgraded client and
 * daemon streams, and reports stream failures.
 */

/** Relays one Docker upgrade request through the request policy and joins the upgraded streams. */
export async function relayUpgradeRequest(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  context: DockerProxyContext,
): Promise<void> {
  socket.on("error", (error) => failUpgrade(socket, context, error));
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const matched = matchDockerRoute(method, url.pathname);
  if (isDeny(matched)) return writeRawReplyForError(socket, deniedReply(matched));
  if (matched.policy.upgrade !== true) {
    return writeRawReplyForError(socket, upgradeNotAllowedReply(matched));
  }
  const body = await readUpgradeRequestBody(req, head, matched);
  if (clientHasLeft(socket)) {
    socket.destroy();
    return;
  }
  if ("kind" in body) return writeRawReplyForError(socket, body);
  const forwardOrError = await decideRequest(matched, url.searchParams, body.text, context);
  if (clientHasLeft(socket)) {
    socket.destroy();
    return;
  }
  if (forwardOrError.kind === "error") return writeRawReplyForError(socket, forwardOrError);
  joinUpgradedStreams(req, socket, body.early, forwardOrError, context);
}

/** Reports a failed upgrade stream and closes the client socket. */
export function failUpgrade(socket: Duplex, context: DockerProxyContext, error: unknown): void {
  context.logger.warn(`nono-paseo: Docker daemon proxy stream failed: ${describeError(error)}`);
  socket.destroy();
}

/** True when the client has left: its socket is destroyed, ended, or closed. */
function clientHasLeft(socket: Duplex): boolean {
  return socket.destroyed || socket.closed || socket.readableEnded;
}

function writeRawReplyForError(socket: Duplex, reply: ProxyErrorReply): void {
  writeRawErrorReply(socket, reply.status, JSON.stringify({ message: reply.message }));
}

function upgradeNotAllowedReply(matched: DockerRouteMatch): ProxyErrorReply {
  return {
    kind: "error",
    status: 403,
    message: `nono-paseo: ${matched.policy.route.name} does not accept a connection upgrade`,
  };
}

/** An upgrade request's strict-JSON body plus any upgraded-stream bytes received with it. */
interface UpgradeBody {
  /** The strict-JSON body; `null` when it exceeds the strict-JSON body limit. */
  readonly text: string | null;
  /** Bytes past the body that belong to the upgraded stream. */
  readonly early: Buffer;
}

/** Reads an upgrade request's body by its route's kind, or the oversized-body error reply. */
async function readUpgradeRequestBody(
  req: IncomingMessage,
  head: Buffer,
  matched: DockerRouteMatch,
): Promise<UpgradeBody | ProxyErrorReply> {
  if (matched.policy.requestBody.kind !== "json") return { text: null, early: head };
  const body = await readUpgradeBody(req, head);
  if (body.text === null) return oversizedBodyReply();
  return { text: body.text === "" ? null : body.text, early: body.early };
}

/**
 * Reads an upgrade request's strict-JSON body. Node can deliver the body in the `head` buffer after
 * the headers instead of the request stream, so both are consulted. `Content-Length`, when
 * present, bounds the body; bytes beyond it in `head` already belong to the upgraded stream.
 */
async function readUpgradeBody(req: IncomingMessage, head: Buffer): Promise<UpgradeBody> {
  const contentLength = contentLengthOf(req.headers["content-length"]);
  if (contentLength === null) {
    if (head.length > MAX_STRICT_JSON_BODY_BYTES) return { text: null, early: Buffer.alloc(0) };
    if (head.length > 0) return { text: head.toString("utf8"), early: Buffer.alloc(0) };
    const body = await readStrictJsonBodyBytes(req);
    return { text: body === null ? null : body.toString("utf8"), early: Buffer.alloc(0) };
  }
  if (contentLength > MAX_STRICT_JSON_BODY_BYTES) return { text: null, early: Buffer.alloc(0) };
  if (head.length >= contentLength) {
    return {
      text: head.subarray(0, contentLength).toString("utf8"),
      early: head.subarray(contentLength),
    };
  }
  const remainder = await readStrictJsonBodyBytes(req);
  if (remainder === null) return { text: null, early: Buffer.alloc(0) };
  // When the stream already holds the whole body, `head` arrived after it and is stream data.
  if (remainder.length >= contentLength) {
    return {
      text: remainder.subarray(0, contentLength).toString("utf8"),
      early: Buffer.concat([head, remainder.subarray(contentLength)]),
    };
  }
  const body = Buffer.concat([head, remainder]);
  if (body.length > MAX_STRICT_JSON_BODY_BYTES) return { text: null, early: Buffer.alloc(0) };
  return {
    text: body.subarray(0, contentLength).toString("utf8"),
    early: body.subarray(contentLength),
  };
}

/** A valid non-negative `Content-Length`, or `null` when the header is absent or unusable. */
function contentLengthOf(value: string | string[] | undefined): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : null;
}

/**
 * Joins the client and daemon sockets after an allowed upgrade.
 *
 * `docker attach` and `exec start` switch the HTTP connection to a raw bidirectional stream once
 * the daemon accepts the upgrade, so the two sockets are joined. Bytes the client sent after its
 * body already belong to the stream and are passed to the daemon first.
 */
function joinUpgradedStreams(
  req: IncomingMessage,
  socket: Duplex,
  early: Buffer,
  forwarded: ForwardedDockerRequest,
  context: DockerProxyContext,
): void {
  const body = forwardedBodyText(forwarded.allowed.request);
  const dockerBuilderContainer = dockerBuilderContainerOfExecStart(forwarded, context);
  if (dockerBuilderContainer !== null) {
    watchDockerBuilderConnection(dockerBuilderContainer, socket, context);
  }
  let daemonRequest: ClientRequest | null = null;
  let daemonSocket: Duplex | null = null;
  socket.on("close", () => {
    daemonRequest?.destroy();
    daemonSocket?.destroy();
  });
  daemonRequest = context.daemon.forward({
    method: req.method ?? "GET",
    path: forwardTarget(forwarded.allowed.request),
    headers: forwardRequestHeaders(req.headers, body, { upgrade: true, streamBody: false }),
  });
  daemonRequest.on("upgrade", (daemonResponse, upgradedSocket, daemonHead) => {
    daemonSocket = upgradedSocket;
    acceptUpgradedStream(socket, early, context, daemonResponse, upgradedSocket, daemonHead);
  });
  daemonRequest.on("response", (daemonResponse) => {
    readBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES).then(
      (text) => {
        const volume = context.objects.dockerWorkspaceVolume();
        const body =
          volume === null
            ? text
            : daemonReplyBodyText(redactReplyBody(parseDaemonReplyBody(text), volume));
        writeRawErrorReply(socket, daemonResponse.statusCode ?? 502, body);
      },
      (error: unknown) => failUpgrade(socket, context, error),
    );
  });
  daemonRequest.on("error", (error) => failUpgrade(socket, context, error));
  daemonRequest.end(body ?? undefined);
}

/**
 * An exec stream into the agent's Docker builder is build activity: the Docker builder counts as
 * busy until the client's connection closes. `containerId` is the builder container identified by
 * `dockerBuilderContainerOfExecStart`; `watchExecConnection` still returns `null`, and nothing is
 * watched, when it is no longer the agent's recorded Docker builder.
 */
function watchDockerBuilderConnection(
  containerId: ContainerId,
  socket: Duplex,
  context: DockerProxyContext,
): void {
  const release = context.dockerBuilder.watchExecConnection(containerId);
  if (release !== null) socket.once("close", release);
}

/**
 * The agent's Docker builder container when an `exec-start` upgrade connects into it, or `null`
 * for any other upgrade route, an unresolved exec instance, or an exec into another container.
 * Only an exec stream into the Docker builder counts as Docker builder activity, so the builder
 * check is made here instead of assuming every exec-start target is the Docker builder.
 */
function dockerBuilderContainerOfExecStart(
  forwarded: ForwardedDockerRequest,
  context: DockerProxyContext,
): ContainerId | null {
  const routeMatch = forwarded.request.routeMatch;
  if (routeMatch.policy.route.name !== "exec-start") return null;
  const exec = forwarded.resolved.execInstance(targetExecId(routeMatch));
  if (exec === null || exec.containerId !== context.objects.dockerBuilder()) return null;
  return exec.containerId;
}

function acceptUpgradedStream(
  socket: Duplex,
  early: Buffer,
  context: DockerProxyContext,
  daemonResponse: IncomingMessage,
  upgradedSocket: Duplex,
  daemonHead: Buffer,
): void {
  upgradedSocket.on("error", (error) => {
    failUpgrade(socket, context, error);
    upgradedSocket.destroy();
  });
  upgradedSocket.on("close", () => socket.destroy());
  socket.write(rawResponseHead(daemonResponse));
  if (daemonHead.length > 0) socket.write(daemonHead);
  if (early.length > 0) upgradedSocket.write(early);
  socket.pipe(upgradedSocket);
  upgradedSocket.pipe(socket);
}
