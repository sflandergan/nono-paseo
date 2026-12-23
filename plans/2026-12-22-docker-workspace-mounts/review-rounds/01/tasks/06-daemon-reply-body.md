# Task 6: Daemon reply body

**Objective:** Parse each relayed Docker reply once, in one proxy module, and let the redaction code work on the parsed value (F20).

**Dependencies:** task 5 (it edits `docker-workspace-mount-replies.ts` too).

**Files** (under `src/runtime-security/docker-access/` unless stated)

- Create: `docker-daemon-proxy/daemon-reply-body.ts`
- Modify: `docker-daemon-proxy/docker-workspace-mount-replies.ts`, `docker-daemon-proxy/http-request-relay.ts`, `docker-daemon-proxy/upgrade-request-relay.ts`
- Modify: `request-policy/docker-workspace-volume-redaction.ts`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.test.ts`

Replies do not change. The existing tests in `docker-workspace-mount-proxy.test.ts` cover inspect, list, wait, and error replies. The plugin's own lookups keep using `parseJsonOrNull` in `docker-daemon-client.ts`.

## Steps

- [ ] Add this test to `test/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.test.ts`, with imports of `parseAbsolutePath`, `agentIdFrom`, and `dockerWorkspaceVolumeName` as in `docker-workspace-mount-proxy.test.ts` and `agent-docker-objects.test.ts`:

```ts
test("an exec start the daemon refuses with the Docker workspace volume's name shows the workspace directory instead", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const name = dockerWorkspaceVolumeName(agentIdFrom("agent-1"));
  const workspaceDirectory = parseAbsolutePath("/work/agent")!;
  await fixture.resources.recordDockerWorkspaceVolume({ name, workspaceDirectory });
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["true"],"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  fixture.daemon.upgradeReply = { status: 500, body: { message: `volume ${name} failed` } };
  const socket = await openRawConnection(fixture);
  socket.write(
    rawRequest(
      "POST",
      `/v1.56/exec/${execId}/start`,
      '{"Detach":false,"Tty":false}',
      UPGRADE_HEADERS,
    ),
  );
  const reply = await textUntil(socket, (text) => text.includes("failed"));
  socket.destroy();
  assert.match(reply, /^HTTP\/1\.1 500/);
  assert.ok(reply.includes("volume /work/agent failed"), reply);
  assert.equal(reply.includes(name), false);
});
```

- [ ] Run `node --test test/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.test.ts`. It passes: this protects the refactoring.
- [ ] Create `daemon-reply-body.ts`:

```ts
import { parseJsonOrNull } from "../docker-daemon-client.ts";

/** Reads a buffered daemon reply body as JSON once, and writes it back as text once. */

/** A reply body as JSON, or as plain text when it is empty or not JSON. */
export type DaemonReplyBody =
  | { readonly kind: "json"; readonly json: unknown }
  | { readonly kind: "text"; readonly text: string };

export function parseDaemonReplyBody(text: string): DaemonReplyBody {
  const json = parseJsonOrNull(text);
  return json === null ? { kind: "text", text } : { kind: "json", json };
}

export function daemonReplyBodyText(body: DaemonReplyBody): string {
  return body.kind === "json" ? JSON.stringify(body.json) : body.text;
}
```

- [ ] In `docker-workspace-volume-redaction.ts`, make `redactVolumeText` redact plain text only: delete its `JSON.parse` and give it the body of `redactString`; `redactVolume` calls it for strings, and `redactString` goes away. Its comment becomes `/** Redacts plain text, such as an error message. */`. `provisioningFailureReply` in `docker-workspace-mount-requests.ts` passes plain text and does not change.
- [ ] In `docker-workspace-mount-replies.ts`, work on parsed bodies:

```ts
export async function hideVolume(
  body: DaemonReplyBody,
  routeName: string,
  volume: DockerWorkspaceVolume,
  context: DockerProxyContext,
): Promise<DaemonReplyBody> {
  if (body.kind === "text") return redactReplyBody(body, volume);
  const json = await withHostBinds(body.json, routeName, volume, context);
  return redactReplyBody({ kind: "json", json }, volume);
}

/** The body with the volume's name and path replaced by the workspace directory. */
export function redactReplyBody(
  body: DaemonReplyBody,
  volume: DockerWorkspaceVolume,
): DaemonReplyBody {
  return body.kind === "json"
    ? { kind: "json", json: redactVolume(body.json, volume) }
    : { kind: "text", text: redactVolumeText(body.text, volume) };
}
```

  `relayHidingVolume` takes `rewrite: (body: DaemonReplyBody) => Promise<DaemonReplyBody>` and still sends the headers first:

```ts
const text = await readBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES);
res.end(daemonReplyBodyText(await rewrite(parseDaemonReplyBody(text))));
```

- [ ] In `relayDaemonReply` in `http-request-relay.ts`, replace everything from `const json = parseJsonOrNull(text);` to `res.end(body);`. The callback passed to `relayHidingVolume` now receives a body instead of text; rename its parameter to `body`.

```ts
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
```

  A text reply no longer calls `handling.body`; before, its result was computed and discarded.
- [ ] In `joinUpgradedStreams` in `upgrade-request-relay.ts`:

```ts
const volume = context.objects.dockerWorkspaceVolume();
const body =
  volume === null
    ? text
    : daemonReplyBodyText(redactReplyBody(parseDaemonReplyBody(text), volume));
```

- [ ] Drop unused imports.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0. `grep -rn "JSON.parse\|parseJsonOrNull" src/runtime-security/docker-access/docker-daemon-proxy src/runtime-security/docker-access/request-policy` lists only `daemon-reply-body.ts`.
- [ ] Commit the changed files:

```text
Parse each relayed Docker reply once (#24)
```
