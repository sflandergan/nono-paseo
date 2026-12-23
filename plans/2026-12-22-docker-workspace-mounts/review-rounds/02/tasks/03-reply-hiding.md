# Task 3: Reply hiding

**Objective:** Explain why error replies are checked for the volume, and keep the hiding in `docker-workspace-mount-replies.ts` (F5, F6).

**Dependencies:** none. Behaviour does not change; `docker-workspace-mount-proxy.test.ts` covers inspect, list, wait, and error replies.

**Files** (under `src/runtime-security/docker-access/docker-daemon-proxy/`)

- Modify: `docker-workspace-mount-replies.ts`, `http-request-relay.ts`

## Steps

- [ ] In `docker-workspace-mount-replies.ts`, use a named check in `volumeToHide`:

```ts
const shows = isErrorReply(status) || ROUTES_SHOWING_VOLUMES.includes(routeName);
```

  and add it after the last exported function:

```ts
/** Docker answers 4xx and 5xx with an error message, which can quote the volume on any route. */
function isErrorReply(status: number): boolean {
  return status >= 400;
}
```

- [ ] Replace `relayHidingVolume` in the same file, so that it hides the volume itself:

```ts
/** Sends the headers at once, then the whole rewritten body; a held wait needs its headers first. */
export async function relayHidingVolume(
  daemonResponse: IncomingMessage,
  res: ServerResponse,
  reply: {
    readonly status: number;
    readonly headers: OutgoingHttpHeaders;
    readonly routeName: string;
    readonly volume: DockerWorkspaceVolume;
  },
  context: DockerProxyContext,
): Promise<void> {
  const { "content-length": _length, ...headers } = reply.headers;
  res.writeHead(reply.status, headers);
  res.flushHeaders();
  const received = parseDaemonReplyBody(
    await readBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES),
  );
  const shown = await hideVolume(received, reply.routeName, reply.volume, context);
  res.end(daemonReplyBodyText(shown));
}
```

- [ ] In `relayDaemonReply` (`http-request-relay.ts`), replace the call and its callback:

```ts
if (volume !== null) {
  const reply = { status, headers, routeName, volume };
  return relayHidingVolume(daemonResponse, res, reply, context);
}
```

  `hideVolume` stays exported and imported, because the buffered replies further down use it.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0.
- [ ] Commit the changed files:

```text
Keep hiding the Docker workspace volume in one module (#24)
```
