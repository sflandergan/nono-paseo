# Task 4: Copy images into a Docker builder

**Objective:** Run the plugin's own commands in a Docker builder container and copy an image from the daemon into it by image ID.

**Dependencies:** Tasks 1, 2, and 3.

**Files:**

- Create: `src/runtime-security/docker-access/docker-builder/docker-builder-exec.ts`
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-copy.ts`
- Create: `src/runtime-security/docker-access/docker-raw-stream.ts`
- Create: `test/runtime-security/docker-access/docker-builder/docker-image-copy.test.ts`
- Create: `test/runtime-security/docker-access/docker-raw-stream.test.ts`
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts`
- Create: `test/runtime-security/docker-access/fake-docker-image-mirror.ts`

**Interfaces:**

- Consumes: `createLineSplitter` (Task 2), `storeCopyCommand(id)` (Task 3), and the existing `DockerDaemonClient.requestJson` and `.forward`.
- Produces:
  - `docker-raw-stream.ts`: `readDockerRawStream(chunks: AsyncIterable<Buffer>): AsyncGenerator<DockerRawStreamOutput>`
  - `docker-builder-exec.ts`: `openDockerBuilderExec(daemon, containerId, command, signal): Promise<DockerBuilderExec>` with `input`, `lines`, `nextLine()`, and `close()`; `runInDockerBuilder(daemon, containerId, command, signal): Promise<string>`
  - `docker-image-copy.ts`: `copyDockerImage(daemon: DockerDaemonClient, containerId: ContainerId, id: DockerImageId, signal: AbortSignal): Promise<void>`
  - `FakeDockerDaemon`: `mirror: FakeDockerImageMirror`, `exportStatus`, `holdExports`, `releaseExports()`, and the restart, image list, and image export routes

**Notes:**

- The exec sets no `User`, so it runs as the container's default user. Never add `User: "root"` and never use Docker's archive API here.
- `store` prints `stored` when the copy exists, otherwise `send`; only then is the image exported.
- Exporting by ID gives exactly one entry in `index.json` on both daemon image stores and cannot pick up another image when the name moves.
- `fake-docker-image-mirror.ts` answers the plugin's commands as the scripts of Task 3 do. Task 5 uses the rest of it.

Diffs show the lines to change with their context. New files are complete. Follow `docs/CODING_GUIDELINES.md`.

- [ ] **Step 1: Write the failing tests and their fakes**

Create `test/runtime-security/docker-access/docker-builder/docker-image-copy.test.ts`:

```ts
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { copyDockerImage } from "../../../../src/runtime-security/docker-access/docker-builder/docker-image-copy.ts";
import { parseDockerImageId } from "../../../../src/runtime-security/docker-access/docker-image-id.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { startFakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

/** Copying one image from the daemon into a Docker builder. */

const COPY_NAME = "1".repeat(64);

async function createFixture(t: TestContext) {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "image-copy-"));
  t.after(() => daemon.close());
  const containerId = parseContainerId("b".repeat(64));
  const imageId = parseDockerImageId(`sha256:${COPY_NAME}`);
  assert.ok(containerId !== null && imageId !== null);
  daemon.addContainer("builder", containerId);
  const client = daemonClientFor(daemon);
  const copy = (signal = new AbortController().signal) =>
    copyDockerImage(client, containerId, imageId, signal);
  const exports = () => daemon.received.filter((entry) => entry.path.startsWith("/images/get"));
  return { daemon, copy, exports };
}

test("an image is exported by its ID and stored under that ID", async (t) => {
  const { daemon, copy } = await createFixture(t);
  await copy();
  assert.deepEqual([...daemon.mirror.copies], [COPY_NAME]);
  assert.deepEqual(daemon.mirror.archives, [`archive of sha256:${COPY_NAME}`]);
});

test("an image the Docker builder already has is not exported again", async (t) => {
  const { daemon, copy, exports } = await createFixture(t);
  daemon.mirror.copies.add(COPY_NAME);
  await copy();
  assert.equal(exports().length, 0);
});

test("a copy fails with the daemon's status when the daemon refuses the export", async (t) => {
  const { daemon, copy } = await createFixture(t);
  daemon.exportStatus = 500;
  await assert.rejects(copy(), /exporting the image failed with status 500/);
  assert.equal(daemon.mirror.copies.size, 0);
});

test("a copy fails with the Docker builder's reason when it cannot store the archive", async (t) => {
  const { daemon, copy } = await createFixture(t);
  daemon.mirror.storeError = "the image archive has no complete OCI layout";
  await assert.rejects(copy(), /the image archive has no complete OCI layout/);
});

test("a copy that takes longer than its time limit fails and stores nothing", async (t) => {
  const { daemon, copy } = await createFixture(t);
  daemon.holdExports = true;
  await assert.rejects(copy(AbortSignal.timeout(50)), /timeout/);
  assert.equal(daemon.mirror.copies.size, 0);
});
```

Create `test/runtime-security/docker-access/docker-raw-stream.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { readDockerRawStream } from "../../../src/runtime-security/docker-access/docker-raw-stream.ts";

/** Reading an exec's stdout and stderr from the daemon's raw stream. */

function frame(type: number, text: string): Buffer {
  const header = Buffer.alloc(8);
  header[0] = type;
  header.writeUInt32BE(Buffer.byteLength(text), 4);
  return Buffer.concat([header, Buffer.from(text)]);
}

async function outputOf(chunks: readonly Buffer[]): Promise<{ stdout: string; stderr: string }> {
  const output = { stdout: "", stderr: "" };
  const arriving = (async function* () {
    yield* chunks;
  })();
  for await (const { stream, bytes } of readDockerRawStream(arriving)) {
    output[stream] += bytes.toString("utf8");
  }
  return output;
}

const STREAM = Buffer.concat([
  frame(1, "open\n"),
  frame(2, "warning"),
  frame(1, ""),
  frame(1, "1 app\n"),
]);

for (const size of [1, 7, STREAM.length]) {
  test(`stdout and stderr are told apart when the stream arrives in pieces of ${size} bytes`, async () => {
    const chunks: Buffer[] = [];
    for (let start = 0; start < STREAM.length; start += size) {
      chunks.push(STREAM.subarray(start, start + size));
    }
    assert.deepEqual(await outputOf(chunks), { stdout: "open\n1 app\n", stderr: "warning" });
  });
}
```

Change `test/runtime-security/docker-access/fake-docker-daemon.ts`:

```diff
@@ -9,6 +9,10 @@ import {
 } from "node:http";
 import { join } from "node:path";
 import type { Duplex } from "node:stream";
+import {
+  createFakeDockerImageMirror,
+  type FakeDockerImageMirror,
+} from "./fake-docker-image-mirror.ts";
 
 /**
  * In-process stand-in for the host Docker daemon on a unix socket, serving the Docker access tests
@@ -150,6 +154,14 @@ export interface FakeDockerDaemon {
   /** How long a container stop takes before it is marked stopped and answered; 0 by default. */
   stopDelayMs: number;
   hasContainer(id: string): boolean;
+  /** The Docker image mirror in the daemon's Docker builder. */
+  readonly mirror: FakeDockerImageMirror;
+  /** The status an image export answers with. */
+  exportStatus: number;
+  /** Makes image exports wait for `releaseExports()`. */
+  holdExports: boolean;
+  /** Answers every held image export. */
+  releaseExports(): void;
   /** Makes the daemon answer `GET /volumes/{name}` with a `local` volume with these options. */
   addVolume(name: string, options?: Readonly<Record<string, string>>): void;
   /** The volume of this name, or `undefined`. */
@@ -173,10 +185,14 @@ interface FakeContainer {
 interface FakeExec {
   readonly id: string;
   readonly containerId: string;
+  readonly command: readonly string[];
 }
 
 const DEFAULT_IMAGE_ID = `sha256:${"a".repeat(64)}`;
 
+const UPGRADED_HEAD =
+  "HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n";
+
 export const BRIDGE_NETWORK = { Id: "1".repeat(64), Name: "bridge" };
 
 export async function startFakeDockerDaemon(directory: string): Promise<FakeDockerDaemon> {
@@ -185,6 +201,8 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
   const volumes = new Map<string, FakeVolume>();
   const images = new Map<string, string>();
   const heldImageReplies: Array<() => void> = [];
+  const heldExports: Array<() => void> = [];
+  const mirror = createFakeDockerImageMirror();
   const pulls: string[] = [];
   const failedLookups = new Map<string, { readonly status: number; readonly body: unknown }>();
   const upgraded = new Set<Duplex>();
@@ -202,6 +220,7 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
         volumes,
         images,
         heldImageReplies,
+        heldExports,
         failedLookups,
         req,
         res,
@@ -280,6 +299,12 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
       images.delete(reference);
     },
     imageProgress: [],
+    mirror,
+    exportStatus: 200,
+    holdExports: false,
+    releaseExports: () => {
+      for (const release of heldExports.splice(0)) release();
+    },
     tagStatus: 201,
     holdImageReplies: false,
     releaseImageReplies: () => {
@@ -296,12 +321,22 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
       daemon.releaseExecLookups();
       daemon.releaseCreates();
       daemon.releaseImageReplies();
+      daemon.releaseExports();
       for (const socket of upgraded) socket.destroy();
       server.closeAllConnections();
       await new Promise<void>((resolve) => server.close(() => resolve()));
     },
   };
   server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
+    const exec = execs.get((req.url ?? "").split("/").at(-2) ?? "");
+    if (exec !== undefined && mirror.handles(exec.command)) {
+      upgraded.add(socket);
+      socket.once("close", () => upgraded.delete(socket));
+      socket.on("error", () => socket.destroy());
+      socket.write(UPGRADED_HEAD);
+      mirror.run(exec.command, socket);
+      return;
+    }
     upgraded.add(socket);
     daemon.upgrades.push({
       method: req.method ?? "",
@@ -322,9 +357,7 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
       );
       return;
     }
-    socket.write(
-      "HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n",
-    );
+    socket.write(UPGRADED_HEAD);
     socket.on("data", (chunk: Buffer) => socket.write(chunk));
   });
   server.listen(daemon.socketPath);
@@ -340,6 +373,7 @@ function answer(
   volumes: Map<string, FakeVolume>,
   images: Map<string, string>,
   heldImageReplies: Array<() => void>,
+  heldExports: Array<() => void>,
   failedLookups: Map<string, { readonly status: number; readonly body: unknown }>,
   req: IncomingMessage,
   res: ServerResponse,
@@ -383,6 +417,20 @@ function answer(
     else res.end();
     return;
   }
+  if (req.method === "GET" && path === "/images/json") {
+    return reply(
+      res,
+      200,
+      [...images].map(([name, id]) => ({ Id: id, RepoTags: [name] })),
+    );
+  }
+  if (req.method === "GET" && path === "/images/get") {
+    const answerExport = (): void =>
+      reply(res, daemon.exportStatus, `archive of ${url.searchParams.get("names")}`);
+    if (daemon.holdExports) heldExports.push(answerExport);
+    else answerExport();
+    return;
+  }
   if (req.method === "POST" && path === "/images/create") {
     return pullImage(daemon, images, url, res);
   }
@@ -429,8 +477,13 @@ function answer(
       return startContainer(daemon, container, res);
     case "POST containers/:ref/stop":
       return stopContainer(daemon, container, res);
+    case "POST containers/:ref/restart":
+      if (container === undefined) return reply(res, 404, { message: "No such container" });
+      daemon.mirror.containerStopped();
+      container.running = true;
+      return reply(res, 204, "");
     case "POST containers/:ref/exec":
-      return createExec(execs, container, res);
+      return createExec(execs, container, res, body);
     case "GET exec/:ref/json": {
       const exec = execs.get(decodeURIComponent(reference));
       if (exec === undefined) return reply(res, 404, { message: "No such exec instance" });
@@ -561,6 +614,7 @@ function stopContainer(
   if (container === undefined) return reply(res, 404, { message: "No such container" });
   const answer = (): void => {
     container.running = false;
+    daemon.mirror.containerStopped();
     reply(res, 204, "");
   };
   if (daemon.stopDelayMs > 0) setTimeout(answer, daemon.stopDelayMs);
@@ -650,10 +704,12 @@ function createExec(
   execs: Map<string, FakeExec>,
   container: FakeContainer | undefined,
   res: ServerResponse,
+  body: string,
 ): void {
   if (container === undefined) return reply(res, 404, { message: "No such container" });
   const id = randomBytes(32).toString("hex");
-  execs.set(id, { id, containerId: container.id });
+  const command = stringsFrom(requestBody(body)["Cmd"]);
+  execs.set(id, { id, containerId: container.id, command });
   reply(res, 201, { Id: id });
 }
 
```

Create `test/runtime-security/docker-access/fake-docker-image-mirror.ts`:

```ts
import type { Duplex } from "node:stream";

/**
 * Stand-in for the Docker image mirror's scripts inside a fake Docker builder: answers the plugin's
 * exec commands as the scripts do and lets a test ask for an image as BuildKit would.
 */

export interface FakeDockerImageMirror {
  /** The names of the image copies in the Docker builder. */
  readonly copies: Set<string>;
  /** The archives received for copies, in order. */
  readonly archives: string[];
  /** The Docker registry hosts BuildKit's configuration has since the last start. */
  readonly configuredHosts: Set<string>;
  /** How many mirror channels were opened. */
  readonly channelsOpened: number;
  /** How many mirror channels are open now. */
  readonly openChannels: number;
  /** Makes the mirror never answer when the plugin opens a channel. */
  silent: boolean;
  /** Makes the mirror end every channel as soon as the plugin opens it. */
  refusesChannels: boolean;
  /** Makes storing a copy fail with this error output; `null` stores it. */
  storeError: string | null;
  /** Sends one request for the image name and resolves with the plugin's answer. */
  ask(name: string): Promise<string>;
  /** Sends text over the open channel as it is. */
  sendRaw(text: string): void;
  /** Drops every open channel. */
  dropChannels(): void;
  /** Whether this exec command runs one of the mirror's scripts. */
  handles(command: readonly string[]): boolean;
  run(command: readonly string[], socket: Duplex): void;
  /** The container stopped or restarted: channels end and BuildKit reads the host list again. */
  containerStopped(): void;
}

const SCRIPTS = ["channel", "store", "remove-copies", "list-hosts"];

export function createFakeDockerImageMirror(): FakeDockerImageMirror {
  const channels = new Set<Duplex>();
  const listedHosts = new Set<string>();
  const answers = new Map<string, (answer: string) => void>();
  let requests = 0;
  let channelsOpened = 0;

  function openChannel(socket: Duplex): void {
    channelsOpened += 1;
    channels.add(socket);
    socket.once("close", () => channels.delete(socket));
    socket.on("end", () => socket.end());
    socket.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split("\n")) {
        const [request = "", ...answer] = line.split(" ");
        answers.get(request)?.(answer.join(" "));
      }
    });
    if (mirror.refusesChannels) socket.end();
    else if (!mirror.silent) print(socket, "open\n");
  }

  function store(copy: string, socket: Duplex): void {
    if (mirror.copies.has(copy)) return end(socket, "stored\n");
    print(socket, "send\n");
    let archive = "";
    socket.on("data", (chunk: Buffer) => (archive += chunk.toString("utf8")));
    socket.on("end", () => {
      if (mirror.storeError !== null) {
        print(socket, mirror.storeError, 2);
        socket.end();
        return;
      }
      mirror.archives.push(archive);
      mirror.copies.add(copy);
      end(socket, "stored\n");
    });
  }

  function sendRaw(text: string): void {
    for (const socket of channels) print(socket, text);
  }

  const mirror: FakeDockerImageMirror = {
    copies: new Set(),
    archives: [],
    configuredHosts: new Set(),
    get channelsOpened() {
      return channelsOpened;
    },
    get openChannels() {
      return channels.size;
    },
    silent: false,
    refusesChannels: false,
    storeError: null,
    ask(name) {
      requests += 1;
      const request = String(requests);
      const answer = new Promise<string>((resolve) => answers.set(request, resolve));
      sendRaw(`${request} ${name}\n`);
      return answer;
    },
    sendRaw,
    dropChannels() {
      for (const socket of channels) socket.destroy();
    },
    handles: ([shell, , , script = ""]) => shell === "sh" && SCRIPTS.includes(script),
    run([, , , script, ...args], socket) {
      if (script === "channel") return openChannel(socket);
      if (script === "store") return store(args[0] ?? "", socket);
      if (script === "remove-copies") {
        for (const copy of mirror.copies) if (!args.includes(copy)) mirror.copies.delete(copy);
        return end(socket, "removed\n");
      }
      for (const host of args) listedHosts.add(host);
      const configured = args.every((host) => mirror.configuredHosts.has(host));
      end(socket, configured ? "configured\n" : "restart\n");
    },
    containerStopped() {
      mirror.dropChannels();
      for (const host of listedHosts) mirror.configuredHosts.add(host);
    },
  };
  return mirror;
}

function print(socket: Duplex, text: string, streamType = 1): void {
  const payload = Buffer.from(text, "utf8");
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  socket.write(Buffer.concat([header, payload]));
}

function end(socket: Duplex, text: string): void {
  print(socket, text);
  socket.end();
}
```

- [ ] **Step 2: Run the tests to see them fail**

```bash
node --test \
  test/runtime-security/docker-access/docker-builder/docker-image-copy.test.ts \
  test/runtime-security/docker-access/docker-raw-stream.test.ts
```

Expected: FAIL. Both new test files fail with `Cannot find module`.

- [ ] **Step 3: Implement**

Create `src/runtime-security/docker-access/docker-builder/docker-builder-exec.ts`:

```ts
import type { Duplex, Writable } from "node:stream";
import { describeError } from "../../error-description.ts";
import { isJsonObject } from "../../json-object.ts";
import { isCreated } from "../docker-daemon-answer.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import { daemonFailure } from "../docker-daemon-failure.ts";
import { parseExecId, type ContainerId, type ExecId } from "../docker-object-id.ts";
import { readDockerRawStream } from "../docker-raw-stream.ts";
import { createLineSplitter } from "../text-lines.ts";

/**
 * Runs the plugin's own commands in a Docker builder container, directly on the daemon and as the
 * container's default user. They are not exec connections of the agent, so they never count as
 * Docker builder activity.
 */

/** One running command. Its output comes from a container the agent controls: treat it as untrusted. */
export interface DockerBuilderExec {
  /** The command's stdin; ending it lets the command see the end of its input. */
  readonly input: Writable;
  /** The lines of the command's stdout. */
  readonly lines: AsyncIterator<string>;
  /** Returns the next line; rejects with the command's error output when there is none. */
  nextLine(): Promise<string>;
  /** Ends the connection, which also ends the command's stdin. */
  close(): void;
}

const MAX_OUTPUT_LINE_LENGTH = 1_024;
const MAX_ERROR_OUTPUT_LENGTH = 1_024;

/** Starts the command. An abort of `signal` ends it, also after it started. */
export async function openDockerBuilderExec(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  command: readonly string[],
  signal: AbortSignal,
): Promise<DockerBuilderExec> {
  const execId = await untilAborted(createExec(daemon, containerId, command), signal);
  const socket = await startExec(daemon, execId, signal);
  // A connection error also ends `lines`, where the caller sees it; unhandled it would be thrown.
  socket.on("error", () => {});
  let errorOutput = "";
  const lines = stdoutLines(socket, (text) => {
    errorOutput = (errorOutput + text).slice(0, MAX_ERROR_OUTPUT_LENGTH);
  });
  return {
    input: socket,
    lines,
    async nextLine() {
      const reason = await lines.next().then(
        (next) => (next.done === true ? "it ended without an answer" : next),
        (error: unknown) => describeError(signal.aborted ? signal.reason : error),
      );
      if (typeof reason !== "string") return reason.value;
      throw new Error(errorOutput.trim() === "" ? reason : errorOutput.trim());
    },
    close: () => socket.destroy(),
  };
}

/** Runs a command that needs no input and returns the first line it prints. */
export async function runInDockerBuilder(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  command: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  const exec = await openDockerBuilderExec(daemon, containerId, command, signal);
  try {
    exec.input.end();
    return await exec.nextLine();
  } finally {
    exec.close();
  }
}

async function createExec(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  command: readonly string[],
): Promise<ExecId> {
  const body = { AttachStdin: true, AttachStdout: true, AttachStderr: true, Cmd: command };
  const answer = await daemon.requestJson(
    "POST",
    `/containers/${containerId}/exec`,
    JSON.stringify(body),
  );
  const id = isCreated(answer) && isJsonObject(answer.json) ? parseExecId(answer.json["Id"]) : null;
  if (id === null) throw daemonFailure("creating an exec in the Docker builder", answer);
  return id;
}

function startExec(
  daemon: DockerDaemonClient,
  execId: ExecId,
  signal: AbortSignal,
): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ Detach: false, Tty: false });
    const request = daemon.forward({
      method: "POST",
      path: `/exec/${execId}/start`,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body, "utf8"),
        Connection: "Upgrade",
        Upgrade: "tcp",
      },
    });
    let connection: Duplex | null = null;
    const abort = (): void => {
      (connection ?? request).destroy();
      reject(signal.reason);
    };
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    request.on("error", (error) => {
      signal.removeEventListener("abort", abort);
      reject(error);
    });
    request.on("response", (response) => {
      signal.removeEventListener("abort", abort);
      response.resume();
      reject(
        new Error(
          `starting an exec in the Docker builder failed with status ${response.statusCode}`,
        ),
      );
    });
    request.on("upgrade", (_response, socket: Duplex, head: Buffer) => {
      connection = socket;
      socket.once("close", () => signal.removeEventListener("abort", abort));
      if (head.length > 0) socket.unshift(head);
      resolve(socket);
    });
    request.end(body);
  });
}

async function* stdoutLines(
  socket: Duplex,
  onErrorOutput: (text: string) => void,
): AsyncGenerator<string, void> {
  const splitter = createLineSplitter(MAX_OUTPUT_LINE_LENGTH);
  for await (const { stream, bytes } of readDockerRawStream(socket)) {
    if (stream === "stdout") yield* splitter.push(bytes);
    else onErrorOutput(bytes.toString("utf8"));
  }
}

/** The promise's result, or a rejection with the abort reason when the signal aborts first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
```

Create `src/runtime-security/docker-access/docker-builder/docker-image-copy.ts`:

```ts
import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { DockerImageId } from "../docker-image-id.ts";
import type { ContainerId } from "../docker-object-id.ts";
import { openDockerBuilderExec } from "./docker-builder-exec.ts";
import { storeCopyCommand } from "./docker-image-mirror-scripts.ts";

/**
 * Copies an image from the daemon into a Docker builder, where its Docker image mirror serves it.
 */

/**
 * Resolves once the Docker builder has a complete copy of the image; an existing copy is kept and
 * nothing is exported. Rejects with the reason when copying fails or `signal` aborts it, which leaves
 * no copy behind.
 */
export async function copyDockerImage(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  id: DockerImageId,
  signal: AbortSignal,
): Promise<void> {
  const exec = await openDockerBuilderExec(daemon, containerId, storeCopyCommand(id), signal);
  try {
    if ((await exec.nextLine()) === "stored") return;
    // Exporting by ID, not by name, so the copy is this image even if the name moves meanwhile.
    const archive = await exportDockerImage(daemon, id, signal);
    // A failed write means the command ended early; its error output says why.
    const sent = pipeline(archive, exec.input, { signal }).then(
      () => null,
      (error: unknown) => error,
    );
    const result = await exec.nextLine();
    const failure = await sent;
    if (failure !== null) throw failure;
    if (result !== "stored") throw new Error("the Docker builder did not store the image");
  } finally {
    exec.close();
  }
}

function exportDockerImage(
  daemon: DockerDaemonClient,
  id: DockerImageId,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const query = new URLSearchParams({ names: id });
    const request = daemon.forward({
      method: "GET",
      path: `/images/get?${query.toString()}`,
      headers: {},
    });
    const abort = (): void => {
      request.destroy(signal.reason);
    };
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    request.once("close", () => signal.removeEventListener("abort", abort));
    request.on("error", reject);
    request.on("response", (response) => {
      if (response.statusCode === 200) return resolve(response);
      response.resume();
      reject(new Error(`exporting the image failed with status ${response.statusCode}`));
    });
    request.end();
  });
}
```

Create `src/runtime-security/docker-access/docker-raw-stream.ts`:

```ts
/**
 * Reads Docker's raw stream format, in which the daemon sends an exec's stdout and stderr over one
 * connection: frames of an 8-byte header, naming the stream and the payload length, and the payload.
 */

/** A piece of one output stream. */
export interface DockerRawStreamOutput {
  readonly stream: "stdout" | "stderr";
  readonly bytes: Buffer;
}

const HEADER_LENGTH = 8;
const STDERR_STREAM_TYPE = 2;

/** Yields the payloads as they arrive; a long payload is yielded in several pieces, never kept. */
export async function* readDockerRawStream(
  chunks: AsyncIterable<Buffer>,
): AsyncGenerator<DockerRawStreamOutput> {
  let header = Buffer.alloc(0);
  let remaining = 0;
  for await (const chunk of chunks) {
    let rest = chunk;
    while (rest.length > 0) {
      if (remaining === 0) {
        const missing = HEADER_LENGTH - header.length;
        header = Buffer.concat([header, rest.subarray(0, missing)]);
        rest = rest.subarray(missing);
        if (header.length < HEADER_LENGTH) break;
        remaining = header.readUInt32BE(4);
      }
      const bytes = rest.subarray(0, remaining);
      if (bytes.length > 0) {
        yield { stream: header[0] === STDERR_STREAM_TYPE ? "stderr" : "stdout", bytes };
      }
      rest = rest.subarray(bytes.length);
      remaining -= bytes.length;
      if (remaining === 0) header = Buffer.alloc(0);
    }
  }
}
```

- [ ] **Step 4: Run the tests and the checks**

Run the command of Step 2 again. Expected: PASS.

Run these three together; they do not depend on each other:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
```

Expected: all pass. Fix formatting with `pnpm run format`.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/docker-access/docker-builder/docker-builder-exec.ts \
  src/runtime-security/docker-access/docker-builder/docker-image-copy.ts \
  src/runtime-security/docker-access/docker-raw-stream.ts \
  test/runtime-security/docker-access/docker-builder/docker-image-copy.test.ts \
  test/runtime-security/docker-access/docker-raw-stream.test.ts \
  test/runtime-security/docker-access/fake-docker-daemon.ts \
  test/runtime-security/docker-access/fake-docker-image-mirror.ts
git commit -m "feat: copy images into a Docker builder (#52)"
```
