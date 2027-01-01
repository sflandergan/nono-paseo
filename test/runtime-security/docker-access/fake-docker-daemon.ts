import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  createServer,
  STATUS_CODES,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import {
  createFakeDockerImageMirror,
  type FakeDockerImageMirror,
} from "./fake-docker-image-mirror.ts";

/**
 * In-process stand-in for the host Docker daemon on a unix socket, serving the Docker access tests
 * with forwarded requests, held replies, and upgrades.
 */

/** A request that reached the daemon on a versioned path, as the proxy forwards it. */
export interface ForwardedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

/** A fake container as tests observe it. */
export interface FakeContainerView {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  readonly running: boolean;
  readonly securityOpt: readonly string[];
  readonly entrypoint: readonly string[];
  readonly command: readonly string[];
}

/** A fake volume as tests observe it. */
export interface FakeVolume {
  readonly Name: string;
  readonly Driver: string;
  readonly Options: unknown;
  readonly Labels: unknown;
}

/**
 * An in-process stand-in for the Docker daemon on a unix socket. Name lookups and pings arrive on
 * unversioned paths and are not listed in `forwarded`; requests the proxy forwards carry `/vX.Y`.
 */
export interface FakeDockerDaemon {
  readonly socketPath: string;
  readonly forwarded: ForwardedRequest[];
  /** Every request the daemon received, versioned or not. */
  readonly received: ForwardedRequest[];
  readonly upgrades: ForwardedRequest[];
  /** An ordinary reply to an upgrade request instead of accepting it; `null` accepts upgrades. */
  upgradeReply: { readonly status: number; readonly body: unknown } | null;
  /** How many sockets accepted through the daemon's `upgrade` event have closed. */
  readonly closedUpgrades: number;
  /** Container-wait responses whose headers are sent while their bodies are held. */
  readonly heldWaits: Array<() => void>;
  /** How many held container-wait responses closed before their body was sent. */
  readonly closedHeldWaits: number;
  /** Sends the body of every held container-wait response. */
  releaseWaits(): void;
  /** Makes `GET /exec/{id}/json` answers wait for `releaseExecLookups()`. */
  holdExecLookups: boolean;
  /** Exec lookups whose answer is withheld while `holdExecLookups` is true. */
  readonly heldExecLookups: Array<() => void>;
  /** Answers every held exec lookup. */
  releaseExecLookups(): void;
  /** The API version the daemon reports from `/_ping` and `/version`. */
  apiVersion: string;
  /** The `GET /info` reply. */
  info: unknown;
  /** The status a container create answers with. */
  createStatus: number;
  /** Makes `POST /containers/create` answers wait for `releaseCreates()`. */
  holdCreates: boolean;
  /** Container creates whose answer is withheld while `holdCreates` is true. */
  readonly heldCreates: Array<() => void>;
  /** Answers every held container create. */
  releaseCreates(): void;
  /** Overrides a successful container create reply; `null` answers with the created container's JSON. */
  createReply: {
    readonly status: number;
    readonly body: string;
    /** Sends the headers and part of the body, then destroys the socket. */
    readonly breaksOff?: boolean;
  } | null;
  /** The status a volume remove answers with. */
  volumeRemoveStatus: number;
  /**
   * Prefixes `Options.device` with `/host_mnt` in volume create replies only, as Docker Desktop for
   * Mac does; volume lookups keep the requested path.
   */
  rewritesDeviceInVolumeCreateReply: boolean;
  /** Runs when a volume create arrives, before the daemon handles it. */
  beforeVolumeCreate: () => void;
  /** Extra bytes padding the `GET /volumes` reply body. */
  volumeListPaddingBytes: number;
  /** Makes an unversioned lookup at `path` answer `status` with `body` instead of its usual reply. */
  failLookup(path: string, status: number, body: unknown): void;
  /**
   * Adds a container; it runs unless `running` is false, its image defaults to `alpine`, and its
   * labels, security options, entrypoint, and command default to empty.
   */
  addContainer(
    name: string,
    id: string,
    options?: {
      readonly image?: string;
      readonly running?: boolean;
      readonly labels?: Readonly<Record<string, string>>;
      readonly securityOpt?: readonly string[];
      readonly entrypoint?: readonly string[];
      readonly command?: readonly string[];
      readonly mounts?: readonly Record<string, unknown>[];
      readonly inheritedMounts?: readonly Record<string, unknown>[];
    },
  ): void;
  /** The container with this name or ID, or `undefined`. */
  container(reference: string): FakeContainerView | undefined;
  /**
   * Adds a named image reference pointing at `id`; a repeated `id` gives one image several names,
   * and a missing `id` creates a new image.
   */
  addImage(reference: string, id?: string): void;
  /**
   * Removes a named image reference. An image whose last name is removed stays listed without a
   * name, as a dangling image in the daemon does.
   */
  removeImage(reference: string): void;
  hasImage(reference: string): boolean;
  /** References pulled through `POST /images/create`, as `repository@digest` or `repository:tag`. */
  readonly pulls: string[];
  /** The status a pull answers with; anything but 200 pulls nothing. */
  pullStatus: number;
  /** The status a container start answers with. */
  startStatus: number;
  /** The message of a failing container start. */
  startError: string;
  /** `State.Error` in container inspect replies. */
  stateError: string;
  /** The body of a released container wait. */
  waitReply: unknown;
  /** How long a container stop takes before it is marked stopped and answered; 0 by default. */
  stopDelayMs: number;
  hasContainer(id: string): boolean;
  /** The Docker image mirror in the daemon's Docker builder. */
  readonly mirror: FakeDockerImageMirror;
  /** The status an image export answers with. */
  exportStatus: number;
  /** Makes image exports wait for `releaseExports()`. */
  holdExports: boolean;
  /** Answers every held image export. */
  releaseExports(): void;
  /** Makes `GET /images/json` answers wait for `releaseImageLists()`. */
  holdImageLists: boolean;
  /** Image list requests whose answer is withheld while `holdImageLists` is true. */
  readonly heldImageLists: Array<() => void>;
  /** Answers every held image list request. */
  releaseImageLists(): void;
  /** Makes the daemon answer `GET /volumes/{name}` with a `local` volume with these options. */
  addVolume(name: string, options?: Readonly<Record<string, string>>): void;
  /** The volume of this name, or `undefined`. */
  volume(name: string): FakeVolume | undefined;
  close(): Promise<void>;
}

interface FakeContainer {
  readonly id: string;
  readonly name: string;
  image: string;
  running: boolean;
  labels: Record<string, string>;
  securityOpt: string[];
  entrypoint: string[];
  command: string[];
  mounts: Record<string, unknown>[];
  inheritedMounts: Record<string, unknown>[];
}

interface FakeExec {
  readonly id: string;
  readonly containerId: string;
  readonly command: readonly string[];
}

interface FakeImage {
  readonly id: string;
  readonly repoTags: string[];
}

const UPGRADED_HEAD =
  "HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n";

export const BRIDGE_NETWORK = { Id: "1".repeat(64), Name: "bridge" };

export async function startFakeDockerDaemon(directory: string): Promise<FakeDockerDaemon> {
  const containers = new Map<string, FakeContainer>();
  const execs = new Map<string, FakeExec>();
  const volumes = new Map<string, FakeVolume>();
  const images = new Map<string, FakeImage>();
  const pulls: string[] = [];
  const failedLookups = new Map<string, { readonly status: number; readonly body: unknown }>();
  const upgraded = new Set<Duplex>();
  let closedUpgrades = 0;
  let closedHeldWaits = 0;
  const heldWaits: Array<() => void> = [];
  const heldExecLookups: Array<() => void> = [];
  const heldCreates: Array<() => void> = [];
  const heldExports: Array<() => void> = [];
  const heldImageLists: Array<() => void> = [];
  const mirror = createFakeDockerImageMirror();
  const server = createServer((req, res) => {
    void readText(req).then((body) =>
      answer(
        daemon,
        containers,
        execs,
        volumes,
        images,
        heldExports,
        heldImageLists,
        failedLookups,
        req,
        res,
        body,
        () => {
          closedHeldWaits += 1;
        },
      ),
    );
  });
  const daemon: FakeDockerDaemon = {
    socketPath: join(directory, "docker.sock"),
    forwarded: [],
    received: [],
    upgrades: [],
    upgradeReply: null,
    get closedUpgrades() {
      return closedUpgrades;
    },
    heldWaits,
    get closedHeldWaits() {
      return closedHeldWaits;
    },
    releaseWaits: () => {
      for (const release of heldWaits.splice(0)) release();
    },
    holdExecLookups: false,
    heldExecLookups,
    releaseExecLookups: () => {
      for (const release of heldExecLookups.splice(0)) release();
    },
    apiVersion: "1.56",
    info: { SecurityOptions: ["name=seccomp,profile=builtin"] },
    createStatus: 201,
    holdCreates: false,
    heldCreates,
    releaseCreates: () => {
      for (const release of heldCreates.splice(0)) release();
    },
    createReply: null,
    volumeRemoveStatus: 204,
    rewritesDeviceInVolumeCreateReply: false,
    beforeVolumeCreate: () => {},
    volumeListPaddingBytes: 0,
    failLookup: (path, status, body) => {
      failedLookups.set(path, { status, body });
    },
    pulls,
    pullStatus: 200,
    startStatus: 204,
    startError: "start failed",
    stateError: "",
    waitReply: { StatusCode: 0 },
    stopDelayMs: 0,
    addContainer: (name, id, options = {}) => {
      const container: FakeContainer = {
        id,
        name,
        image: options.image ?? "alpine",
        running: options.running ?? true,
        labels: { ...options.labels },
        securityOpt: [...(options.securityOpt ?? [])],
        entrypoint: [...(options.entrypoint ?? [])],
        command: [...(options.command ?? [])],
        mounts: [...(options.mounts ?? [])],
        inheritedMounts: [...(options.inheritedMounts ?? [])],
      };
      containers.set(name, container);
      containers.set(id, container);
    },
    container: (reference) => containers.get(reference),
    addImage: (reference, id) => {
      addNamedImage(images, reference, id);
    },
    removeImage: (reference) => {
      for (const image of images.values()) {
        const index = image.repoTags.indexOf(reference);
        if (index !== -1) {
          image.repoTags.splice(index, 1);
          return;
        }
      }
    },
    hasImage: (reference) => findImageByReference(images, reference) !== undefined,
    hasContainer: (id) => containers.has(id),
    mirror,
    exportStatus: 200,
    holdExports: false,
    releaseExports: () => {
      for (const release of heldExports.splice(0)) release();
    },
    holdImageLists: false,
    heldImageLists,
    releaseImageLists: () => {
      for (const release of heldImageLists.splice(0)) release();
    },
    addVolume: (name, options) => {
      volumes.set(name, { Name: name, Driver: "local", Options: options ?? null, Labels: {} });
    },
    volume: (name) => volumes.get(name),
    close: async () => {
      daemon.releaseWaits();
      daemon.releaseExecLookups();
      daemon.releaseCreates();
      daemon.releaseExports();
      daemon.releaseImageLists();
      for (const socket of upgraded) socket.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const exec = execs.get((req.url ?? "").split("/").at(-2) ?? "");
    if (exec !== undefined && mirror.handles(exec.command)) {
      upgraded.add(socket);
      socket.once("close", () => upgraded.delete(socket));
      socket.on("error", () => socket.destroy());
      socket.write(UPGRADED_HEAD);
      mirror.run(exec.command, socket);
      return;
    }
    upgraded.add(socket);
    daemon.upgrades.push({
      method: req.method ?? "",
      path: req.url ?? "",
      headers: req.headers,
      body: head.toString("utf8"),
    });
    socket.once("close", () => {
      upgraded.delete(socket);
      closedUpgrades += 1;
    });
    socket.on("end", () => socket.destroy());
    if (daemon.upgradeReply !== null) {
      const { status, body } = daemon.upgradeReply;
      const text = JSON.stringify(body);
      socket.end(
        `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(text, "utf8")}\r\nConnection: close\r\n\r\n${text}`,
      );
      return;
    }
    socket.write(UPGRADED_HEAD);
    socket.on("data", (chunk: Buffer) => socket.write(chunk));
  });
  server.listen(daemon.socketPath);
  await once(server, "listening");
  return daemon;
}

/** Answers the few daemon routes the proxy tests use; `:ref` stands for the second path segment. */
function answer(
  daemon: FakeDockerDaemon,
  containers: Map<string, FakeContainer>,
  execs: Map<string, FakeExec>,
  volumes: Map<string, FakeVolume>,
  images: Map<string, FakeImage>,
  heldExports: Array<() => void>,
  heldImageLists: Array<() => void>,
  failedLookups: Map<string, { readonly status: number; readonly body: unknown }>,
  req: IncomingMessage,
  res: ServerResponse,
  body: string,
  onWaitClosed: () => void,
): void {
  const url = new URL(req.url ?? "/", "http://docker");
  const versioned = /^\/v\d+\.\d+(?=\/)/.exec(url.pathname);
  daemon.received.push({
    method: req.method ?? "",
    path: url.pathname + url.search,
    headers: req.headers,
    body,
  });
  if (versioned !== null)
    daemon.forwarded.push({
      method: req.method ?? "",
      path: url.pathname + url.search,
      headers: req.headers,
      body,
    });
  const path = versioned === null ? url.pathname : url.pathname.slice(versioned[0].length);
  const failedLookup = versioned === null ? failedLookups.get(path) : undefined;
  if (failedLookup !== undefined) return reply(res, failedLookup.status, failedLookup.body);
  const [, first = "", reference = "", action = ""] = path.split("/");
  const container = containers.get(decodeURIComponent(reference));
  if (req.method === "GET" && path === "/images/json") {
    const answerImages = (): void =>
      reply(
        res,
        200,
        [...images.values()].map((image) => ({
          Id: image.id,
          RepoTags: [...image.repoTags],
        })),
      );
    if (daemon.holdImageLists) heldImageLists.push(answerImages);
    else answerImages();
    return;
  }
  if (req.method === "GET" && path === "/images/get") {
    const answerExport = (): void =>
      reply(res, daemon.exportStatus, `archive of ${url.searchParams.get("names")}`);
    if (daemon.holdExports) heldExports.push(answerExport);
    else answerExport();
    return;
  }
  const imageInspect = req.method === "GET" ? /^\/images\/(.+)\/json$/.exec(path) : null;
  if (imageInspect !== null) {
    const image = findImageByReference(images, decodeURIComponent(imageInspect[1]));
    return image === undefined
      ? reply(res, 404, { message: "No such image" })
      : reply(res, 200, { Id: image.id });
  }
  if (req.method === "POST" && path === "/images/create") {
    return pullImage(daemon, images, url, res);
  }
  switch (
    `${req.method} ${first}${reference === "" ? "" : "/:ref"}${action === "" ? "" : `/${action}`}`
  ) {
    case "GET _ping":
    case "HEAD _ping":
      return reply(res, 200, "OK", { "Api-Version": daemon.apiVersion, "Builder-Version": "2" });
    case "GET version":
      return reply(res, 200, {
        ApiVersion: daemon.apiVersion,
        MinAPIVersion: "1.24",
        Version: "29.0.0",
      });
    case "GET info":
      return reply(res, 200, daemon.info);
    case "GET containers/:ref": // GET /containers/json lists all containers
      return reply(res, 200, [...new Set(containers.values())].map(listRow));
    case "POST containers/:ref": // POST /containers/create
      return createContainer(daemon, containers, url, res, body);
    case "GET containers/:ref/json":
      return container === undefined
        ? reply(res, 404, { message: "No such container" })
        : reply(res, 200, {
            Id: container.id,
            Name: `/${container.name}`,
            Config: {
              Image: container.image,
              Labels: container.labels,
              Entrypoint: container.entrypoint,
              Cmd: container.command,
            },
            State: { Running: container.running, Error: daemon.stateError },
            HostConfig: {
              SecurityOpt: container.securityOpt,
              ...(container.mounts.length === 0 ? {} : { Mounts: container.mounts }),
            },
            Mounts: mountPoints(container),
          });
    case "DELETE containers/:ref":
      return removeContainer(containers, container, res);
    case "POST containers/:ref/start":
      return startContainer(daemon, container, res);
    case "POST containers/:ref/stop":
      return stopContainer(daemon, container, res);
    case "POST containers/:ref/restart":
      if (container === undefined) return reply(res, 404, { message: "No such container" });
      daemon.mirror.containerStopped();
      container.running = true;
      return reply(res, 204, "");
    case "POST containers/:ref/exec":
      return createExec(execs, container, res, body);
    case "GET exec/:ref/json": {
      const exec = execs.get(decodeURIComponent(reference));
      if (exec === undefined) return reply(res, 404, { message: "No such exec instance" });
      const answerExec = (): void =>
        reply(res, 200, { ID: exec.id, ContainerID: exec.containerId });
      if (daemon.holdExecLookups) daemon.heldExecLookups.push(answerExec);
      else answerExec();
      return;
    }
    case "POST containers/:ref/wait":
      return holdContainerWait(daemon, res, onWaitClosed);
    case "GET networks/:ref":
      return reference === "bridge" || reference === BRIDGE_NETWORK.Id
        ? reply(res, 200, { ...BRIDGE_NETWORK, Containers: {} })
        : reply(res, 404, { message: "network not found" });
    case "DELETE networks/:ref":
      return reply(res, 204, "");
    case "GET volumes":
      return reply(
        res,
        200,
        daemon.volumeListPaddingBytes === 0
          ? { Volumes: [] }
          : { Volumes: [], Warning: "x".repeat(daemon.volumeListPaddingBytes) },
      );
    case "POST volumes/:ref":
      return reference === "create"
        ? createVolume(daemon, volumes, res, body)
        : reply(res, 404, { message: "page not found" });
    case "GET volumes/:ref": {
      const volume = volumes.get(decodeURIComponent(reference));
      return volume === undefined
        ? reply(res, 404, { message: "no such volume" })
        : reply(res, 200, volume);
    }
    case "DELETE volumes/:ref":
      if (daemon.volumeRemoveStatus === 204) volumes.delete(decodeURIComponent(reference));
      return reply(
        res,
        daemon.volumeRemoveStatus,
        daemon.volumeRemoveStatus === 204 ? "" : { message: "volume is in use" },
      );
    default:
      return reply(res, 404, { message: "page not found" });
  }
}

function holdContainerWait(
  daemon: FakeDockerDaemon,
  res: ServerResponse,
  onWaitClosed: () => void,
): void {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.flushHeaders();
  res.once("close", () => {
    if (!res.writableFinished) onWaitClosed();
  });
  daemon.heldWaits.push(() => res.end(JSON.stringify(daemon.waitReply)));
}

function createContainer(
  daemon: FakeDockerDaemon,
  containers: Map<string, FakeContainer>,
  url: URL,
  res: ServerResponse,
  body: string,
): void {
  const answerCreate = (): void => {
    if (daemon.createStatus !== 201)
      return reply(res, daemon.createStatus, { message: "create failed" });
    const name = url.searchParams.get("name");
    if (name !== null && containers.has(name)) {
      return reply(res, 409, {
        message: `Conflict. The container name "/${name}" is already in use`,
      });
    }
    const id = randomBytes(32).toString("hex");
    const request = requestBody(body);
    const image = request["Image"];
    daemon.addContainer(name ?? id.slice(0, 12), id, {
      image: typeof image === "string" ? image : "alpine",
      running: false,
      labels: labelsFrom(request),
      securityOpt: securityOptFrom(request),
      entrypoint: stringsFrom(request["Entrypoint"]),
      command: stringsFrom(request["Cmd"]),
      mounts: mountsFrom(request),
    });
    if (daemon.createReply !== null) return replyCreateOverride(daemon.createReply, res);
    reply(res, 201, { Id: id, Warnings: [] });
  };
  if (daemon.holdCreates) daemon.heldCreates.push(answerCreate);
  else answerCreate();
}

function pullImage(
  daemon: FakeDockerDaemon,
  images: Map<string, FakeImage>,
  url: URL,
  res: ServerResponse,
): void {
  if (daemon.pullStatus !== 200) return reply(res, daemon.pullStatus, { message: "pull failed" });
  const fromImage = url.searchParams.get("fromImage") ?? "";
  const tag = url.searchParams.get("tag") ?? "latest";
  const reference = tag.startsWith("sha256:") ? `${fromImage}@${tag}` : `${fromImage}:${tag}`;
  daemon.pulls.push(reference);
  addNamedImage(images, reference);
  reply(res, 200, '{"status":"Pull complete"}');
}

function addNamedImage(images: Map<string, FakeImage>, reference: string, id?: string): void {
  if (findImageByReference(images, reference) !== undefined) return;
  const imageId = id ?? `sha256:${randomBytes(32).toString("hex")}`;
  const existing = images.get(imageId);
  if (existing !== undefined) {
    existing.repoTags.push(reference);
    return;
  }
  images.set(imageId, { id: imageId, repoTags: [reference] });
}

function findImageByReference(
  images: ReadonlyMap<string, FakeImage>,
  reference: string,
): FakeImage | undefined {
  for (const image of images.values()) {
    if (image.repoTags.includes(reference)) return image;
  }
  return undefined;
}

function startContainer(
  daemon: FakeDockerDaemon,
  container: FakeContainer | undefined,
  res: ServerResponse,
): void {
  if (container === undefined) return reply(res, 404, { message: "No such container" });
  if (daemon.startStatus !== 204)
    return reply(res, daemon.startStatus, { message: daemon.startError });
  container.running = true;
  reply(res, 204, "");
}

function stopContainer(
  daemon: FakeDockerDaemon,
  container: FakeContainer | undefined,
  res: ServerResponse,
): void {
  if (container === undefined) return reply(res, 404, { message: "No such container" });
  const answer = (): void => {
    container.running = false;
    daemon.mirror.containerStopped();
    reply(res, 204, "");
  };
  if (daemon.stopDelayMs > 0) setTimeout(answer, daemon.stopDelayMs);
  else answer();
}

function replyCreateOverride(
  override: NonNullable<FakeDockerDaemon["createReply"]>,
  res: ServerResponse,
): void {
  const body = Buffer.from(override.body, "utf8");
  res.writeHead(override.status, {
    "Content-Type": "application/json",
    "Content-Length": String(body.length),
  });
  if (override.breaksOff !== true) {
    res.end(body);
    return;
  }
  res.write(body.subarray(0, Math.max(1, Math.floor(body.length / 2))), () =>
    res.socket?.destroy(),
  );
}

/** Creates a volume, or answers with the existing one of that name as Docker does. */
function createVolume(
  daemon: FakeDockerDaemon,
  volumes: Map<string, FakeVolume>,
  res: ServerResponse,
  body: string,
): void {
  daemon.beforeVolumeCreate();
  const request = requestBody(body);
  const name =
    typeof request["Name"] === "string" && request["Name"] !== ""
      ? request["Name"]
      : randomBytes(16).toString("hex");
  const volume = volumes.get(name) ?? {
    Name: name,
    Driver: "local",
    Options: request["DriverOpts"] ?? null,
    Labels: request["Labels"] ?? {},
  };
  volumes.set(name, volume);
  reply(res, 201, daemon.rewritesDeviceInVolumeCreateReply ? withHostMntDevice(volume) : volume);
}

function withHostMntDevice(volume: FakeVolume): FakeVolume {
  const options = volume.Options as Readonly<Record<string, string>>;
  return { ...volume, Options: { ...options, device: `/host_mnt${options["device"]}` } };
}

function requestBody(body: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function labelsFrom(request: Record<string, unknown>): Record<string, string> {
  const labels = request["Labels"];
  if (typeof labels !== "object" || labels === null || Array.isArray(labels)) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(labels)) {
    if (typeof value === "string") result[key] = value;
  }
  return result;
}

function securityOptFrom(request: Record<string, unknown>): string[] {
  const hostConfig = request["HostConfig"];
  if (typeof hostConfig !== "object" || hostConfig === null || Array.isArray(hostConfig)) return [];
  return stringsFrom((hostConfig as Record<string, unknown>)["SecurityOpt"]);
}

function stringsFrom(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function createExec(
  execs: Map<string, FakeExec>,
  container: FakeContainer | undefined,
  res: ServerResponse,
  body: string,
): void {
  if (container === undefined) return reply(res, 404, { message: "No such container" });
  const id = randomBytes(32).toString("hex");
  const command = stringsFrom(requestBody(body)["Cmd"]);
  execs.set(id, { id, containerId: container.id, command });
  reply(res, 201, { Id: id });
}

function removeContainer(
  containers: Map<string, FakeContainer>,
  container: FakeContainer | undefined,
  res: ServerResponse,
): void {
  if (container === undefined) return reply(res, 404, { message: "No such container" });
  containers.delete(container.id);
  containers.delete(container.name);
  reply(res, 204, "");
}

function listRow(container: FakeContainer): Record<string, unknown> {
  return {
    Id: container.id,
    Names: [`/${container.name}`],
    Image: "alpine",
    Created: 1700000000,
    State: "running",
    Status: "Up",
    Ports: [],
    Labels: { ...container.labels },
    Mounts: mountPoints(container).length === 0 ? [{ Source: "/secret" }] : mountPoints(container),
  };
}

function mountsFrom(request: Record<string, unknown>): Record<string, unknown>[] {
  const hostConfig = request["HostConfig"];
  const mounts = (hostConfig as Record<string, unknown> | undefined)?.["Mounts"];
  return Array.isArray(mounts) ? (mounts as Record<string, unknown>[]) : [];
}

/** The daemon's view of volume mounts, which drops the subpath. */
function mountPoints(container: FakeContainer): Record<string, unknown>[] {
  return [...container.mounts, ...container.inheritedMounts].map((mount) => ({
    Type: "volume",
    Name: mount["Source"],
    Source: `/var/lib/docker/volumes/${String(mount["Source"])}/_data`,
    Destination: mount["Target"],
    Driver: "local",
    Mode: "z",
    RW: mount["ReadOnly"] !== true,
    Propagation: "",
  }));
}

function reply(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(text)),
    ...headers,
  });
  res.end(text);
}

async function readText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
