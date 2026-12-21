# Task 01 — Provision the Docker builder on container lists

## Objective

Generalize and rename the HTTP relay's provisioning step so a `container-list` request
provisions the agent's Docker builder before it is decided (logging and continuing on failure),
while the existing `container-inspect` behavior (500 reply on failure) is unchanged.

## Files

- Create: `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts`
- Delete: `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-inspect.ts` (via `git rm`)
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts:28,48`
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts:33`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`

## Dependencies

None. This is the first task. Tasks 03 and 04 depend on it.

## Interfaces

- Consumes:
  - `DockerRouteMatch` (`matched.policy.route.name` is `"container-list"`, `"container-inspect"`,
    or another route name) from
    `src/runtime-security/docker-access/request-policy/docker-route-policy.ts:89`
  - `targetContainerReference(matched): ContainerReference` from
    `src/runtime-security/docker-access/request-policy/docker-route-path.ts:115` — throws when
    the matched path names no container, so it must only be called for container routes that
    name a container (never for `container-list`, whose target is `null`)
  - `DockerProxyContext` from
    `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts:30`,
    with exactly the members this task uses: `context.dockerBuilder.name: DockerBuilderName`,
    `context.dockerBuilder.provision(): Promise<void>`,
    `context.logger.warn(message: string): void`
  - `ProxyErrorReply` from
    `src/runtime-security/docker-access/docker-daemon-proxy/proxy-error-reply.ts`
- Produces:
  - `provisionDockerBuilderOnInspectOrList(matched: DockerRouteMatch, context: DockerProxyContext): Promise<ProxyErrorReply | null>`
    in `provision-docker-builder-on-request.ts`:
    - Trigger: the route is `container-list`, or `container-inspect` naming the Docker builder
      (`targetContainerReference(matched)` equals `context.dockerBuilder.name`). Every other
      route, and an inspect not naming the Docker builder, returns `null` without provisioning.
    - On a trigger it awaits `context.dockerBuilder.provision()` and returns `null` on success.
    - On rejection it logs `nono-paseo: could not prepare the agent's Docker builder: <reason>`
      via `context.logger.warn`, then returns `{ kind: "error", status: 500, message }` for
      `container-inspect` and `null` for `container-list` (the list is decided and forwarded as
      today).
  - The relay in `http-request-relay.ts` keeps its current shape; only the import and call name
    change (`provisionDockerBuilderOnInspectOrList` at line 48, imported from
    `./provision-docker-builder-on-request.ts` at line 28).
  - Concurrent or repeated provisioning keeps the provisioner's existing adopt-or-create
    semantics (`DockerBuilderProvisioner.provision()` in `docker-builder-provisioner.ts:53`);
    this task adds no locking.

## Background for this task (read before Step 1)

Current state, verified in the codebase:

- `provision-docker-builder-on-inspect.ts:19` exports `provisionDockerBuilderOnInspect`, which
  returns `null` unless the route is `container-inspect` naming the Docker builder, then awaits
  `context.dockerBuilder.provision()`, answering 500 with
  `nono-paseo: could not prepare the agent's Docker builder: <reason>` on failure (also logged).
- `http-request-relay.ts:48` awaits it after route matching and before the body is read or the
  request decided; a non-null reply is sent and the request is not forwarded (lines 49-52).
- `filterContainerList` (`container-operation-route-policies.ts:165`) returns the agent's own
  rows whole when the row `Id` is in the agent's snapshot. Provisioning records the builder ID
  (`recordDockerBuilder`), so after provisioning the builder's daemon row is returned whole.
- The proxy test fixture `startFixture` (`proxy-test-support.ts:84`) wires a real provisioner
  against the fake daemon and already seeds an `other-db` container. The fake daemon's list
  handler (`fake-docker-daemon.ts:306`) answers `GET /containers/json` with `listRow` for every
  container, including a `Mounts` field that only whole rows keep. `creations(daemon)` in
  `docker-builder-proxy.test.ts:16` counts `POST /containers/create` requests the daemon
  received, including ones answered with an error status.
- Restarting a stopped builder needs no new code path: `provision()` already starts a
  recorded stopped builder (`runRecordedBuilder` in `docker-builder-provisioner.ts:87`), and a
  list reuses the same `provision()` call, so an idle-stopped builder restarts on a list
  exactly as on an inspect (its start-if-stopped behavior is covered by the provisioner
  tests in `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`).
- Existing tests that must keep passing unchanged: "inspecting the agent's Docker builder by
  name creates, records, and starts it before the inspect is answered", "inspecting another
  container does not create a Docker builder", "an inspect finds a stopped Docker builder and
  starts it again", "an inspect that cannot prepare the Docker builder is answered 500"
  (all in `docker-builder-proxy.test.ts`).

## Steps

- [ ] **Step 1: Write the failing tests**

Append these two tests to
`test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
immediately after the existing test "an inspect finds a stopped Docker builder and starts it
again" (ends at line 47). No new imports are needed.

```ts
test("listing containers starts a missing Docker builder and shows its row in full", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(fixture, "GET", "/v1.56/containers/json?all=1");
  assert.equal(reply.status, 200, reply.text);
  const builderId = fixture.resources.dockerBuilder();
  assert.ok(builderId !== null);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
  assert.equal(creations(fixture.daemon), 1);
  const rows = reply.json as Array<Record<string, unknown>>;
  const builderRow = rows.find((row) => row["Id"] === builderId) ?? {};
  assert.deepEqual(builderRow["Names"], [`/${fixture.builderName}`]);
  assert.ok("Mounts" in builderRow);
});

test("a container list that failed to start a Docker builder still shows the daemon's other containers", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createStatus = 500;
  const reply = await send(fixture, "GET", "/v1.56/containers/json?all=1");
  assert.equal(reply.status, 200, reply.text);
  assert.equal(creations(fixture.daemon), 1);
  assert.equal(fixture.resources.dockerBuilder(), null);
  const rows = reply.json as Array<Record<string, unknown>>;
  assert.ok(
    rows.some((row) =>
      ((row["Names"] as readonly string[] | undefined) ?? []).includes("/other-db"),
    ),
  );
  assert.equal(
    rows.some((row) =>
      ((row["Names"] as readonly string[] | undefined) ?? []).includes(
        `/${fixture.builderName}`,
      ),
    ),
    false,
  );
});
```

Notes on the assertions:

- The first test asserts the observable outcome (builder created, recorded, running; its
  listing row present with `Names` and the whole-row-only `Mounts` field). It does not assert
  logs.
- The second test asserts the observable outcome of a failed preparation (200 reply, the
  daemon's `other-db` row still shown, no Docker builder row, nothing recorded) — not the
  logged warning. `creations(fixture.daemon) === 1` proves provisioning was attempted on the
  list (the fake daemon received the create and answered 500); before this task it is 0.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
Expected: FAIL. The first new test fails at `assert.ok(builderId !== null)` (no provisioning on
list today, so `dockerBuilder()` is still `null`). The second new test fails at
`assert.equal(creations(fixture.daemon), 1)` (0 creations attempted). The five existing tests
in the file pass.

- [ ] **Step 3: Create the generalized provisioning module**

Create `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts`
with exactly this content:

```ts
import { describeError } from "../../error-description.ts";
import { targetContainerReference } from "../request-policy/docker-route-path.ts";
import type { DockerRouteMatch } from "../request-policy/docker-route-policy.ts";
import type { DockerProxyContext } from "./docker-request-decision.ts";
import type { ProxyErrorReply } from "./proxy-error-reply.ts";

/**
 * Provisions the agent's Docker builder before the request it triggered is decided or
 * forwarded: when buildx inspects it by name, and when the agent lists containers.
 */

/**
 * buildx always inspects the Docker builder's container before connecting and retries while it
 * is missing or stopped, so the inspect is the moment to create or start it. A container list
 * is the other moment an agent looks for its Docker builder (`docker ps`), so it provisions
 * too; before provisioning the container does not exist and a list legitimately shows nothing.
 *
 * On a container inspect naming the Docker builder, returns the 500 reply when provisioning
 * fails (also logged). On a container list, a provisioning failure is only logged with the same
 * message: a read-only listing must not fail wholesale because builder preparation failed, and
 * the Docker builder row is simply absent until a later provision succeeds. Every other
 * request is untouched. Returns `null` otherwise.
 */
export async function provisionDockerBuilderOnInspectOrList(
  matched: DockerRouteMatch,
  context: DockerProxyContext,
): Promise<ProxyErrorReply | null> {
  if (!isProvisioningTrigger(matched, context)) return null;
  try {
    await context.dockerBuilder.provision();
    return null;
  } catch (error) {
    const message = preparationFailureMessage(error);
    context.logger.warn(message);
    return matched.policy.route.name === "container-inspect"
      ? { kind: "error", status: 500, message }
      : null;
  }
}

/** Whether the request is a container list, or an inspect naming the agent's Docker builder. */
function isProvisioningTrigger(matched: DockerRouteMatch, context: DockerProxyContext): boolean {
  const routeName = matched.policy.route.name;
  if (routeName === "container-list") return true;
  if (routeName !== "container-inspect") return false;
  const reference: string = targetContainerReference(matched);
  return reference === context.dockerBuilder.name;
}

/** The warning and 500-reply message when the agent's Docker builder cannot be prepared. */
function preparationFailureMessage(error: unknown): string {
  return `nono-paseo: could not prepare the agent's Docker builder: ${describeError(error)}`;
}
```

Why this shape:

- One trigger condition and one `try`/`catch` serve both routes: the failure is logged the same
  way, and only the returned value differs (the 500 reply for an inspect, `null` for a list).
- `isProvisioningTrigger` returns for `container-list` before calling `targetContainerReference`,
  which would throw for the list route (its target is `null`). Keep the `const reference: string`
  annotation: `ContainerReference` and `DockerBuilderName` are distinct branded types and
  comparing them directly does not typecheck.
- `preparationFailureMessage` is shared, so the inspect 500 reply text is byte-for-byte what it
  was before (the existing "an inspect that cannot prepare the Docker builder is answered 500"
  test asserts it).
- Both functions are under the 40-line review threshold in CODING_GUIDELINES.

- [ ] **Step 4: Point the relay at the new module and delete the old one**

In `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts`, replace
line 28:

```ts
import { provisionDockerBuilderOnInspect } from "./provision-docker-builder-on-inspect.ts";
```

with:

```ts
import { provisionDockerBuilderOnInspectOrList } from "./provision-docker-builder-on-request.ts";
```

and replace line 48:

```ts
  const builderFailure = await provisionDockerBuilderOnInspect(matched, context);
```

with:

```ts
  const builderFailure = await provisionDockerBuilderOnInspectOrList(matched, context);
```

Do not change anything else in the relay: lines 49-52 already send the returned failure reply
and stop, which is exactly the inspect behavior; the list path returns `null` and flows on to
`decideRequest` as required. The upgrade relay
(`upgrade-request-relay.ts`) does not call the provisioning step today and this task does not
add it there: `container-list` and `container-inspect` are plain HTTP routes, and an upgrade
request for them is refused with 403 before any provisioning question arises.

Then remove the old module (its only production importer was the relay):

```bash
git rm src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-inspect.ts
```

- [ ] **Step 5: Update the DockerProxyContext contract comment**

In `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts`, replace
line 33:

```ts
  /** The agent's Docker builder: provisioned on its inspect, and busy while an exec stream into it is open. */
```

with:

```ts
  /** The agent's Docker builder: provisioned on its inspect or on a container list, and busy while an exec stream into it is open. */
```

- [ ] **Step 6: Run the focused tests and the static checks**

Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
Expected: PASS (7 tests: the 5 existing ones unchanged, plus the 2 new ones).

Run: `pnpm run typecheck`
Expected: PASS (no remaining references to the deleted module).

Run: `pnpm run format`
Expected: completes; Prettier owns layout. If it reformats any touched file, that is part of
this task's diff.

Run: `pnpm run format:check`
Expected: PASS.

Also run the neighboring proxy suites that issue container lists through a real provisioner,
to confirm provisioning-on-list does not disturb them (their forwarded-request assertions are
unaffected because provisioner daemon calls use unversioned paths, which the fake daemon does
not record in `forwarded`):

Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts test/runtime-security/docker-access/docker-daemon-proxy/daemon-version-and-reachability.test.ts test/runtime-security/docker-access/docker-daemon-proxy/agent-docker-object-changes.test.ts test/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.test.ts`
Expected: PASS (all). In particular: "a refused request after an allowed one on the same
keep-alive connection is not forwarded" still forwards exactly
`["/v1.56/containers/json"]`; "an unversioned request is forwarded at the daemon's API
version…" still sees `/v1.50/containers/json` first in `forwarded`; and "an unknown query
parameter is rejected with forbidden status even when the Docker daemon is unreachable" still
answers 403 (provisioning fails against the closed daemon, is logged, and the list is then
decided and refused as before).

- [ ] **Step 7: Commit**

```bash
git add src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts
git commit -m "feat: provision the Docker builder on container lists"
```

(The deletion of `provision-docker-builder-on-inspect.ts` was already staged by `git rm` in
Step 4; verify with `git status` that exactly these five paths are staged before committing.)

## Acceptance checks

- A container list creates, records, and starts a missing Docker builder, and its
  whole row (including `Mounts`) is in the reply.
- A failed provisioning on list still returns 200 with the daemon's rows and no builder row.
- Inspect behavior is byte-for-byte unchanged, including the 500 message; all pre-existing
  tests in the touched files pass without modification.
- `provision-docker-builder-on-inspect.ts` no longer exists; no source file imports it.
