# Task 05 — Watch exec connections at the call site

**Objective:** The upgrade relay decides at the call site that only an exec-start into the
agent's Docker builder is watched, so the code no longer reads as if every upgraded connection
has a watcher.

**Finding:** F9 (PR thread 4987401351: "I'd rather move the check to the caller … You get the
impression that every upgrade has a watcher.").

## Context

`src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts`:

```ts
function joinUpgradedStreams(forwarded, socket, early, context): void {
  const body = forwardedBodyText(forwarded.allowed.request);
  watchDockerBuilderConnection(forwarded, socket, context);
  ...
}

function watchDockerBuilderConnection(forwarded, socket, context): void {
  const routeMatch = forwarded.request.routeMatch;
  if (routeMatch.policy.route.name !== "exec-start") return;
  const exec = forwarded.resolved.execInstance(targetExecId(routeMatch));
  const release =
    exec === null ? null : context.dockerBuilder.watchExecConnection(exec.containerId);
  if (release !== null) socket.once("close", release);
}
```

`context.dockerBuilder.watchExecConnection(containerId)` returns `null` for any container other
than the agent's recorded Docker builder. Behavior must not change.

## Files

- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts`
- Test (unchanged, run only): `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`

## Steps

- [ ] **Restructure without changing behavior:**
  1. Add a private helper `execContainerOf(forwarded): ContainerId | null`. It returns the exec
     instance's container for an `exec-start` route and `null` for every other route.
  2. In `joinUpgradedStreams`, replace the call with:

     ```ts
     const execContainer = execContainerOf(forwarded);
     if (execContainer !== null) watchDockerBuilderConnection(execContainer, socket, context);
     ```

  3. Make `watchDockerBuilderConnection(containerId, socket, context)` take the container ID. Its
     only job is then to register the release on close.
  4. Keep its comment: an exec stream into the agent's Docker builder is build activity.

  Keep callers above callees, following the file-organisation rules.

- [ ] **Verify:**
  `node --test test/runtime-security/docker-access/docker-daemon-proxy/*.test.ts` passes. Then run
  `pnpm run typecheck` and `pnpm run format`.

- [ ] **Commit:** `Decide at the call site which upgraded connections count as Docker builder activity`
