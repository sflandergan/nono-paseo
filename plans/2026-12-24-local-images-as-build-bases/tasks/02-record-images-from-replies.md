# Task 2: Record images from load, tag, and build replies

**Objective:** Record an Agent Docker image for every name a successful load, tag, or legacy build reports, before the client sees the end of the reply.

**Dependencies:** Task 1.

**Files:**

- Create: `src/runtime-security/docker-access/docker-daemon-proxy/agent-docker-image-recording.ts`
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts`
- Create: `src/runtime-security/docker-access/docker-image-lookup.ts`
- Modify: `src/runtime-security/docker-access/request-policy/docker-route-policy.ts`
- Modify: `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`
- Create: `src/runtime-security/docker-access/text-lines.ts`
- Create: `test/runtime-security/docker-access/docker-daemon-proxy/agent-docker-image-recording.test.ts`
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts`
- Create: `test/runtime-security/docker-access/text-lines.test.ts`

**Interfaces:**

- Consumes: `parseDockerImageName(value, tag?)`, `parseDockerImageId(value)`, and `AgentDockerObjects.recordDockerImage({ name, id })` from Task 1.
- Produces:
  - `docker-image-lookup.ts`: `lookUpDockerImageId(daemon: DockerDaemonClient, name: DockerImageName): Promise<DockerImageId | null>`
  - `text-lines.ts`: `createLineSplitter(maxLength: number): LineSplitter` with `push(chunk: Buffer): readonly string[]`
  - `DaemonResponseHandling.dockerImages?: NameInRequest | NamesInReply`
  - `FakeDockerDaemon`: `addImage(reference, id?)`, `removeImage(reference)`, `imageProgress`, `tagStatus`, `holdImageReplies`, `releaseImageReplies()`

**Notes:**

- The daemon reports `{"stream":"Loaded image: app:dev\n"}` and `{"stream":"Successfully tagged app:dev\n"}`. An untagged load reports `Loaded image ID: sha256:…`, which names nothing.
- Build step output arrives in the same `stream` messages, so a build name counts only when the request asked for it with `t`.
- A tag reply is empty and its headers may already end it (`Content-Length: 0`), so the tag is recorded before anything is sent.

Diffs show the lines to change with their context. New files are complete. Follow `docs/CODING_GUIDELINES.md`.

- [ ] **Step 1: Write the failing tests and their fakes**

Create `test/runtime-security/docker-access/docker-daemon-proxy/agent-docker-image-recording.test.ts`:

```ts
import assert from "node:assert/strict";
import { request } from "node:http";
import test from "node:test";
import { eventually, send, startFixture, type ProxyFixture } from "./proxy-test-support.ts";

/** Which images the Docker daemon proxy records as the agent's Agent Docker images, and when. */

const APP_ID = `sha256:${"1".repeat(64)}`;
const TOOL_ID = `sha256:${"2".repeat(64)}`;

function namesOf(fixture: ProxyFixture): readonly string[] {
  return fixture.resources.dockerImages().map((image) => image.name);
}

test("loading app:dev and ghcr.io/me/tool:1 records both with the images they point to", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.addImage("docker.io/library/app:dev", APP_ID);
  fixture.daemon.addImage("ghcr.io/me/tool:1", TOOL_ID);
  fixture.daemon.imageProgress = [
    { status: "Loading layer" },
    { stream: "Loaded image: app:dev\n" },
    { stream: "Loaded image: ghcr.io/me/tool:1\n" },
  ];
  const reply = await send(fixture, "POST", "/v1.56/images/load?quiet=1", "archive");
  assert.equal(reply.status, 200);
  assert.match(reply.text, /Loaded image: app:dev.*Loaded image: ghcr\.io\/me\/tool:1/s);
  assert.deepEqual(fixture.resources.dockerImages(), [
    { name: "docker.io/library/app:dev", id: APP_ID },
    { name: "ghcr.io/me/tool:1", id: TOOL_ID },
  ]);
});

test("loading an untagged image records nothing", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.imageProgress = [{ stream: `Loaded image ID: ${APP_ID}\n` }];
  await send(fixture, "POST", "/v1.56/images/load", "archive");
  assert.deepEqual(namesOf(fixture), []);
  assert.deepEqual(fixture.warnings, []);
});

test("load messages reach the client while the load is still running", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.holdImageReplies = true;
  fixture.daemon.imageProgress = [{ status: "Loading layer" }];
  let received = "";
  const req = request({
    socketPath: fixture.proxy.socketPath,
    method: "POST",
    path: "/v1.56/images/load",
    agent: false,
  });
  req.on("response", (res) => res.on("data", (chunk: Buffer) => (received += chunk.toString())));
  req.end("archive");
  await eventually(() => received.includes("Loading layer"), "the first load message");
  fixture.daemon.releaseImageReplies();
});

for (const query of ["repo=ghcr.io%2Fme%2Fapp&tag=dev", "repo=ghcr.io%2Fme%2Fapp%3Adev"]) {
  test(`tagging an image with ${query} records ghcr.io/me/app:dev`, async (t) => {
    const fixture = await startFixture(t);
    fixture.daemon.addImage("ghcr.io/me/app:dev", APP_ID);
    const reply = await send(fixture, "POST", `/v1.56/images/alpine/tag?${query}`);
    assert.equal(reply.status, 201);
    assert.deepEqual(fixture.resources.dockerImages(), [
      { name: "ghcr.io/me/app:dev", id: APP_ID },
    ]);
  });
}

test("a tag request the daemon refuses records nothing", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.addImage("docker.io/library/app:dev", APP_ID);
  fixture.daemon.tagStatus = 404;
  await send(fixture, "POST", "/v1.56/images/missing/tag?repo=app&tag=dev");
  assert.deepEqual(namesOf(fixture), []);
});

test("a legacy build tagged app:dev records app:dev and not alpine, which only a build step printed", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.addImage("docker.io/library/app:dev", APP_ID);
  fixture.daemon.addImage("docker.io/library/alpine:latest", TOOL_ID);
  fixture.daemon.imageProgress = [
    { stream: "Successfully tagged alpine:latest\n" },
    { stream: "Successfully tagged app:dev\n" },
  ];
  await send(fixture, "POST", "/v1.56/build?t=app%3Adev", "context");
  assert.deepEqual(namesOf(fixture), ["docker.io/library/app:dev"]);
});

test("a loaded image that cannot be looked up leaves the load successful and logs its name", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.imageProgress = [{ stream: "Loaded image: app:dev\n" }];
  const reply = await send(fixture, "POST", "/v1.56/images/load", "archive");
  assert.equal(reply.status, 200);
  assert.deepEqual(namesOf(fixture), []);
  assert.match(
    fixture.warnings[0],
    /could not record the agent's image docker\.io\/library\/app:dev \(the Docker daemon has no such image\)/,
  );
});
```

Change `test/runtime-security/docker-access/fake-docker-daemon.ts`:

```diff
@@ -116,8 +116,20 @@ export interface FakeDockerDaemon {
   ): void;
   /** The container with this name or ID, or `undefined`. */
   container(reference: string): FakeContainerView | undefined;
-  /** Makes the daemon answer image lookups for `reference` with 200. */
-  addImage(reference: string): void;
+  /**
+   * Makes the daemon answer image lookups for `reference` with this image ID, which defaults to
+   * `sha256:` and 64 times "a".
+   */
+  addImage(reference: string, id?: string): void;
+  removeImage(reference: string): void;
+  /** The reply of `POST /images/load` and `POST /build`, one JSON message per entry. */
+  imageProgress: readonly unknown[];
+  /** The status an image tag answers with. */
+  tagStatus: number;
+  /** Makes image load and build replies wait for `releaseImageReplies()` after their messages. */
+  holdImageReplies: boolean;
+  /** Ends every held image load and build reply. */
+  releaseImageReplies(): void;
   hasImage(reference: string): boolean;
   /** References pulled through `POST /images/create`, as `repository@digest` or `repository:tag`. */
   readonly pulls: string[];
@@ -157,13 +169,16 @@ interface FakeExec {
   readonly containerId: string;
 }
 
+const DEFAULT_IMAGE_ID = `sha256:${"a".repeat(64)}`;
+
 export const BRIDGE_NETWORK = { Id: "1".repeat(64), Name: "bridge" };
 
 export async function startFakeDockerDaemon(directory: string): Promise<FakeDockerDaemon> {
   const containers = new Map<string, FakeContainer>();
   const execs = new Map<string, FakeExec>();
   const volumes = new Map<string, FakeVolume>();
-  const images = new Set<string>();
+  const images = new Map<string, string>();
+  const heldImageReplies: Array<() => void> = [];
   const pulls: string[] = [];
   const failedLookups = new Map<string, { readonly status: number; readonly body: unknown }>();
   const upgraded = new Set<Duplex>();
@@ -174,9 +189,21 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
   const heldCreates: Array<() => void> = [];
   const server = createServer((req, res) => {
     void readText(req).then((body) =>
-      answer(daemon, containers, execs, volumes, images, failedLookups, req, res, body, () => {
-        closedHeldWaits += 1;
-      }),
+      answer(
+        daemon,
+        containers,
+        execs,
+        volumes,
+        images,
+        heldImageReplies,
+        failedLookups,
+        req,
+        res,
+        body,
+        () => {
+          closedHeldWaits += 1;
+        },
+      ),
     );
   });
   const daemon: FakeDockerDaemon = {
@@ -238,8 +265,17 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
       containers.set(id, container);
     },
     container: (reference) => containers.get(reference),
-    addImage: (reference) => {
-      images.add(reference);
+    addImage: (reference, id = DEFAULT_IMAGE_ID) => {
+      images.set(reference, id);
+    },
+    removeImage: (reference) => {
+      images.delete(reference);
+    },
+    imageProgress: [],
+    tagStatus: 201,
+    holdImageReplies: false,
+    releaseImageReplies: () => {
+      for (const release of heldImageReplies.splice(0)) release();
     },
     hasImage: (reference) => images.has(reference),
     hasContainer: (id) => containers.has(id),
@@ -251,6 +287,7 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
       daemon.releaseWaits();
       daemon.releaseExecLookups();
       daemon.releaseCreates();
+      daemon.releaseImageReplies();
       for (const socket of upgraded) socket.destroy();
       server.closeAllConnections();
       await new Promise<void>((resolve) => server.close(() => resolve()));
@@ -293,7 +330,8 @@ function answer(
   containers: Map<string, FakeContainer>,
   execs: Map<string, FakeExec>,
   volumes: Map<string, FakeVolume>,
-  images: Set<string>,
+  images: Map<string, string>,
+  heldImageReplies: Array<() => void>,
   failedLookups: Map<string, { readonly status: number; readonly body: unknown }>,
   req: IncomingMessage,
   res: ServerResponse,
@@ -322,9 +360,20 @@ function answer(
   const container = containers.get(decodeURIComponent(reference));
   const imageInspect = req.method === "GET" ? /^\/images\/(.+)\/json$/.exec(path) : null;
   if (imageInspect !== null) {
-    return images.has(decodeURIComponent(imageInspect[1]))
-      ? reply(res, 200, { Id: `sha256:${"a".repeat(64)}` })
-      : reply(res, 404, { message: "No such image" });
+    const id = images.get(decodeURIComponent(imageInspect[1]));
+    return id === undefined
+      ? reply(res, 404, { message: "No such image" })
+      : reply(res, 200, { Id: id });
+  }
+  if (req.method === "POST" && /^\/images\/.+\/tag$/.test(path)) {
+    return reply(res, daemon.tagStatus, "");
+  }
+  if (req.method === "POST" && (path === "/images/load" || path === "/build")) {
+    res.writeHead(200, { "Content-Type": "application/json" });
+    for (const message of daemon.imageProgress) res.write(`${JSON.stringify(message)}\r\n`);
+    if (daemon.holdImageReplies) heldImageReplies.push(() => res.end());
+    else res.end();
+    return;
   }
   if (req.method === "POST" && path === "/images/create") {
     return pullImage(daemon, images, url, res);
@@ -464,7 +513,7 @@ function createContainer(
 
 function pullImage(
   daemon: FakeDockerDaemon,
-  images: Set<string>,
+  images: Map<string, string>,
   url: URL,
   res: ServerResponse,
 ): void {
@@ -473,7 +522,7 @@ function pullImage(
   const tag = url.searchParams.get("tag") ?? "latest";
   const reference = tag.startsWith("sha256:") ? `${fromImage}@${tag}` : `${fromImage}:${tag}`;
   daemon.pulls.push(reference);
-  images.add(reference);
+  images.set(reference, DEFAULT_IMAGE_ID);
   reply(res, 200, '{"status":"Pull complete"}');
 }
 
```

Create `test/runtime-security/docker-access/text-lines.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { createLineSplitter } from "../../../src/runtime-security/docker-access/text-lines.ts";

/** Splitting a chunked byte stream into lines. */

test("a line that arrives in two chunks is returned once it is complete", () => {
  const lines = createLineSplitter(20);
  const bytes = Buffer.from("größe\r\nnext\nrest");
  assert.deepEqual(lines.push(bytes.subarray(0, 3)), []);
  assert.deepEqual(lines.push(bytes.subarray(3)), ["größe", "next"]);
  assert.deepEqual(lines.push(Buffer.from("\n")), ["rest"]);
});

test("a line longer than 5 characters is left out and the line after it is returned", () => {
  const lines = createLineSplitter(5);
  assert.deepEqual(lines.push(Buffer.from("123456\nshort\n")), ["short"]);
  assert.deepEqual(lines.push(Buffer.from("1234567")), []);
  assert.deepEqual(lines.push(Buffer.from("89\nnext\n")), ["next"]);
});
```

- [ ] **Step 2: Run the tests to see them fail**

```bash
node --test \
  test/runtime-security/docker-access/docker-daemon-proxy/agent-docker-image-recording.test.ts \
  test/runtime-security/docker-access/text-lines.test.ts
```

Expected: FAIL. `text-lines.test.ts` fails with `Cannot find module`, and the five tests that expect a recorded image or a warning fail. The tests that expect no record, and the one for streaming, pass already.

- [ ] **Step 3: Implement**

Create `src/runtime-security/docker-access/docker-daemon-proxy/agent-docker-image-recording.ts`:

```ts
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { describeError } from "../../error-description.ts";
import { parseJsonOrNull } from "../../parse-json.ts";
import { lookUpDockerImageId } from "../docker-image-lookup.ts";
import type { DockerImageName } from "../docker-image-name.ts";
import type { DockerRequest, NamesInReply } from "../request-policy/docker-route-policy.ts";
import { createLineSplitter } from "../text-lines.ts";
import type { DockerProxyContext } from "./docker-proxy-context.ts";

/**
 * Records Agent Docker images while the Docker daemon proxy relays the reply that names them.
 */

/** The longest progress message read for an image name; longer ones are only relayed. */
const MAX_PROGRESS_MESSAGE_LENGTH = 65_536;

/**
 * Records the image each name points to now. A name that cannot be recorded is reported and never
 * fails the request: the image exists, it only cannot be a build base.
 */
export async function recordDockerImages(
  names: Iterable<DockerImageName>,
  context: DockerProxyContext,
): Promise<void> {
  for (const name of names) {
    try {
      const id = await lookUpDockerImageId(context.daemon, name);
      if (id === null) throw new Error("the Docker daemon has no such image");
      await context.objects.recordDockerImage({ name, id });
    } catch (error) {
      context.logger.warn(
        `nono-paseo: could not record the agent's image ${name} (${describeError(error)}); builds cannot use it as a base`,
      );
    }
  }
}

/**
 * Relays the reply as it arrives and records the images its progress messages name. The client gets
 * the end of the reply only after the records are saved, so its next build sees them. A reply that
 * breaks off still records the images it named.
 */
export async function relayRecordingDockerImages(
  daemonResponse: IncomingMessage,
  res: ServerResponse,
  reply: {
    readonly status: number;
    readonly headers: OutgoingHttpHeaders;
    readonly request: DockerRequest;
    readonly nameIn: NamesInReply["nameIn"];
  },
  context: DockerProxyContext,
): Promise<void> {
  // With a length, the client would take the last byte as the end, before the records are saved.
  const { "content-length": _length, ...headers } = reply.headers;
  res.writeHead(reply.status, headers);
  res.flushHeaders();
  const lines = createLineSplitter(MAX_PROGRESS_MESSAGE_LENGTH);
  const names = new Set<DockerImageName>();
  const record = async (): Promise<void> => {
    const reported = [...names];
    names.clear();
    await recordDockerImages(reported, context);
  };
  try {
    await pipeline(
      daemonResponse,
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          for (const line of lines.push(chunk)) {
            const name = reply.nameIn(parseJsonOrNull(line), reply.request);
            if (name !== null) names.add(name);
          }
          yield chunk;
        }
        await record();
      },
      res,
    );
  } finally {
    await record();
  }
}
```

Change `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts`:

```diff
@@ -9,6 +9,7 @@ import type {
   DaemonResponseContext,
   DockerRequestBody,
 } from "../request-policy/docker-route-policy.ts";
+import { recordDockerImages, relayRecordingDockerImages } from "./agent-docker-image-recording.ts";
 import {
   daemonReplyBodyText,
   parseDaemonReplyBody,
@@ -148,7 +149,8 @@ function forwardRequest(
 }
 
 /**
- * Buffered routes are saved and handled before the reply; others are piped.
+ * Buffered routes are saved and handled before the reply; others are piped, and Agent Docker images
+ * they name are recorded on the way.
  *
  * A route is buffered when its `daemonResponse` shapes the body or records object changes.
  */
@@ -164,6 +166,15 @@ async function relayDaemonReply(
   const headers = daemonReplyHeaders(daemonResponse.headers, handling, responseContext);
   const routeName = inFlight.request.routeMatch.policy.route.name;
   const volume = volumeToHide(routeName, status, context);
+  const images = isSuccess(status) ? handling?.dockerImages : undefined;
+  if (images?.from === "reply") {
+    const reply = { status, headers, request: inFlight.request, nameIn: images.nameIn };
+    return relayRecordingDockerImages(daemonResponse, res, reply, context);
+  }
+  if (images?.from === "request") {
+    const name = images.name(inFlight.request);
+    if (name !== null) await recordDockerImages([name], context);
+  }
   if (handling?.body === undefined && handling?.changes === undefined) {
     if (volume !== null) {
       const reply = { status, headers, routeName, volume };
@@ -214,7 +225,7 @@ async function readReplyBody(
     return await readBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES);
   } catch (error: unknown) {
     const changes = inFlight.request.routeMatch.policy.daemonResponse?.changes;
-    if (status >= 200 && status < 300 && changes !== undefined) {
+    if (isSuccess(status) && changes !== undefined) {
       await applyObjectChanges(changes(null, daemonResponseContext(inFlight)), context.objects);
       context.logger.warn(
         `nono-paseo: ${inFlight.request.routeMatch.policy.route.name} succeeded (status ${status}) but its reply could not be read (${describeError(error)}); an object it created may not be recorded`,
@@ -233,7 +244,7 @@ async function applyReplyObjectChanges(
   context: DockerProxyContext,
 ): Promise<void> {
   const changes = inFlight.request.routeMatch.policy.daemonResponse?.changes;
-  if (status < 200 || status >= 300 || changes === undefined) return;
+  if (!isSuccess(status) || changes === undefined) return;
   if (json === null && text !== "") {
     context.logger.warn(
       `nono-paseo: ${inFlight.request.routeMatch.policy.route.name} succeeded (status ${status}) but its reply was not JSON; an object it created may not be recorded`,
@@ -242,6 +253,10 @@ async function applyReplyObjectChanges(
   await applyObjectChanges(changes(json, daemonResponseContext(inFlight)), context.objects);
 }
 
+function isSuccess(status: number): boolean {
+  return status >= 200 && status < 300;
+}
+
 /** Applies every object change in order; each change is saved before the next one starts. */
 async function applyObjectChanges(
   changes: readonly AgentDockerObjectChange[],
```

Create `src/runtime-security/docker-access/docker-image-lookup.ts`:

```ts
import { isJsonObject } from "../json-object.ts";
import { isNotFound, isOk } from "./docker-daemon-answer.ts";
import type { DockerDaemonClient } from "./docker-daemon-client.ts";
import { daemonFailure } from "./docker-daemon-failure.ts";
import { parseDockerImageId, type DockerImageId } from "./docker-image-id.ts";
import type { DockerImageName } from "./docker-image-name.ts";

/**
 * Looks up which image a name points to in the daemon.
 */

/** The image the name points to now, or `null` when the daemon has no such name. */
export async function lookUpDockerImageId(
  daemon: DockerDaemonClient,
  name: DockerImageName,
): Promise<DockerImageId | null> {
  const answer = await daemon.requestJson("GET", `/images/${name}/json`);
  if (isNotFound(answer)) return null;
  const id =
    isOk(answer) && isJsonObject(answer.json) ? parseDockerImageId(answer.json["Id"]) : null;
  if (id === null) throw daemonFailure(`inspecting the image ${name}`, answer);
  return id;
}
```

Change `src/runtime-security/docker-access/request-policy/docker-route-policy.ts`:

```diff
@@ -1,5 +1,6 @@
 import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
 import type { AgentDockerObject, AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
+import type { DockerImageName } from "../docker-image-name.ts";
 import type { DockerApiVersion } from "../docker-api-version.ts";
 import type { VolumeName } from "../volume-name.ts";
 import type { DockerFieldPolicies } from "./docker-field-policy.ts";
@@ -44,6 +45,20 @@ export interface DaemonResponseHandling {
     daemonBody: unknown,
     context: DaemonResponseContext,
   ) => readonly AgentDockerObjectChange[];
+  /** Where a 2xx reply's Agent Docker images are named; the proxy records them. */
+  readonly dockerImages?: NameInRequest | NamesInReply;
+}
+
+/** The request itself names the image, so it is recorded before the reply is relayed. */
+export interface NameInRequest {
+  readonly from: "request";
+  readonly name: (request: DockerRequest) => DockerImageName | null;
+}
+
+/** The reply's progress messages name the images; each JSON message is passed as it arrives. */
+export interface NamesInReply {
+  readonly from: "reply";
+  readonly nameIn: (message: unknown, request: DockerRequest) => DockerImageName | null;
 }
 
 /** The request and daemon answers a route's response handling may inspect. */
```

Change `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`:

```diff
@@ -1,3 +1,5 @@
+import { isJsonObject } from "../../../json-object.ts";
+import { parseDockerImageName, type DockerImageName } from "../../docker-image-name.ts";
 import { networkReference, type NetworkReference } from "../../docker-object-reference.ts";
 import { oneOf, text, unrestricted } from "../docker-field-policy-expressions.ts";
 import type { DockerFieldPolicies, DockerFieldPolicy } from "../docker-field-policy.ts";
@@ -9,7 +11,11 @@ import {
 import { CONTAINER_MODE_PREFIX } from "../docker-namespace-modes.ts";
 import { noDockerObjectReferences } from "../docker-object-references.ts";
 import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
-import type { DockerRoutePolicy, ReviewedDockerRequest } from "../docker-route-policy.ts";
+import type {
+  DockerRequest,
+  DockerRoutePolicy,
+  ReviewedDockerRequest,
+} from "../docker-route-policy.ts";
 
 /**
  * Route policies for registry, image and build endpoints.
@@ -121,6 +127,7 @@ export const imageRoutePolicies: readonly DockerRoutePolicy[] = [
     route: { name: "image-tag", methods: ["POST"], path: "/images/{image...}/tag" },
     queryParameters: { repo: unrestricted, tag: unrestricted },
     requestBody: { kind: "none" },
+    daemonResponse: { dockerImages: { from: "request", name: newTagName } },
   },
   {
     route: { name: "image-remove", methods: ["DELETE"], path: "/images/{image...}" },
@@ -131,6 +138,7 @@ export const imageRoutePolicies: readonly DockerRoutePolicy[] = [
     route: { name: "image-load", methods: ["POST"], path: "/images/load" },
     queryParameters: { quiet: unrestricted, platform: unrestricted },
     requestBody: { kind: "stream" },
+    daemonResponse: { dockerImages: { from: "reply", nameIn: loadedImageName } },
   },
   {
     route: { name: "image-save", methods: ["GET"], path: "/images/get" },
@@ -141,6 +149,7 @@ export const imageRoutePolicies: readonly DockerRoutePolicy[] = [
     route: { name: "image-build", methods: ["POST"], path: "/build" },
     queryParameters: imageBuildParameters,
     requestBody: { kind: "stream" },
+    daemonResponse: { dockerImages: { from: "reply", nameIn: builtImageName } },
   },
 ];
 
@@ -152,6 +161,33 @@ function decideImagePull(request: ReviewedDockerRequest): DockerPolicyDecision {
     : allow(request.forward);
 }
 
+/** The name `POST /images/{image}/tag` gives the image. */
+function newTagName(request: DockerRequest): DockerImageName | null {
+  return parseDockerImageName(request.query.get("repo"), request.query.get("tag") || undefined);
+}
+
+/** The name in the daemon's `Loaded image: <name>`; an untagged load reports only an image ID. */
+function loadedImageName(message: unknown): DockerImageName | null {
+  return nameAfter("Loaded image: ", message);
+}
+
+/**
+ * The name in the daemon's `Successfully tagged <name>`, when the build asked for it with `t`: the
+ * output of a build step arrives in the same messages and could contain the same words.
+ */
+function builtImageName(message: unknown, request: DockerRequest): DockerImageName | null {
+  const name = nameAfter("Successfully tagged ", message);
+  const requested = request.query.getAll("t").map((tag) => parseDockerImageName(tag));
+  return requested.includes(name) ? name : null;
+}
+
+function nameAfter(prefix: string, message: unknown): DockerImageName | null {
+  const text = isJsonObject(message) ? message["stream"] : null;
+  return typeof text === "string" && text.startsWith(prefix)
+    ? parseDockerImageName(text.slice(prefix.length).trimEnd())
+    : null;
+}
+
 /** The network reference a build's `networkmode` names, when it needs the daemon's lookup. */
 function buildNetworkReference(value: string): NetworkReference | null {
   return isUnresolvedBuildNetworkMode(value) ||
```

Create `src/runtime-security/docker-access/text-lines.ts`:

```ts
import { StringDecoder } from "node:string_decoder";

/** Splits a byte stream that arrives in chunks into lines of limited length. */

/** Collects chunks and returns the lines they complete. */
export interface LineSplitter {
  /**
   * Returns the lines completed by this chunk, without their line ends. A line longer than the
   * limit is left out, so a sender cannot make the splitter keep more than one line of that length.
   */
  push(chunk: Buffer): readonly string[];
}

/** Creates a splitter for lines of at most `maxLength` characters. */
export function createLineSplitter(maxLength: number): LineSplitter {
  const decoder = new StringDecoder("utf8");
  let partial = "";
  let tooLong = false;
  return {
    push(chunk) {
      const [first = "", ...rest] = decoder.write(chunk).split("\n");
      const segments = [partial + first, ...rest];
      const lines: string[] = [];
      for (const segment of segments.slice(0, -1)) {
        if (!tooLong && segment.length <= maxLength) lines.push(segment.replace(/\r$/, ""));
        tooLong = false;
      }
      partial = segments.at(-1) ?? "";
      if (partial.length > maxLength) {
        partial = "";
        tooLong = true;
      }
      return lines;
    },
  };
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
git add src/runtime-security/docker-access/docker-daemon-proxy/agent-docker-image-recording.ts \
  src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts \
  src/runtime-security/docker-access/docker-image-lookup.ts \
  src/runtime-security/docker-access/request-policy/docker-route-policy.ts \
  src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts \
  src/runtime-security/docker-access/text-lines.ts \
  test/runtime-security/docker-access/docker-daemon-proxy/agent-docker-image-recording.test.ts \
  test/runtime-security/docker-access/fake-docker-daemon.ts \
  test/runtime-security/docker-access/text-lines.test.ts
git commit -m "feat: record images from load, tag, and build replies (#52)"
```
