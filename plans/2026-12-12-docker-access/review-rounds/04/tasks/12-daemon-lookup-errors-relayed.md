# 12 — Daemon lookup errors relayed

**Objective:** When the proxy's own lookup of a container, network, exec instance, or volume gets
a daemon error instead of `200` or `404`, the client receives the daemon's status and message, and
the object is never treated as absent.

**Branch:** `feature/14-docker-access`.

**Findings:** F19 (low; operator added it to this round and chose to relay the daemon's status).

**Dependencies:** task 11.

**Files (modify):**
- `src/runtime-security/docker-access/docker-object-resolution.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/proxy-error-reply.ts`
- `test/runtime-security/docker-access/fake-docker-daemon.ts`
- the proxy test file covering HTTP relay (`http-request-relay.test.ts`, from task 09) and
  `test/runtime-security/docker-access/docker-object-resolution*.test.ts` if one exists
  (`ls test/runtime-security/docker-access`)

## The defect

`resolveContainers`, `resolveNetworks`, `resolveExecInstances`, and `resolveVolumes`
(`docker-object-resolution.ts:62-118` at `03f2248`) check only `status === 200`; any other status
counts as "the daemon knows no such object", and for a volume "the name is free". So:

- a daemon `500` on `GET /containers/<ref>/json` becomes 404 `no such container: <ref>`;
- a daemon `500` on `GET /volumes/<name>` lets `volume-create` treat an existing volume as free
  (`volume-route-policies.ts:43`). Docker answers a create for an existing name with that volume,
  and the proxy records it as the agent's, giving the agent inspect and remove on a volume it did
  not create. Rare (needs a daemon fault) but an ownership bypass.

## Design

- Only `404` means absent. `200` resolves as today.
- Any other status stops resolution: `DockerObjectResolution` gains a third case,
  `{ readonly answered: "error"; readonly status: number; readonly message: string }` — choose a
  discriminant consistent with task 04 (for example
  `kind: "resolved" | "unreachable" | "daemon-error"`, replacing `reachable`). `message` is the
  daemon's JSON `message` field, or `Docker daemon answered <status> to <lookup path>` when the
  body has none.
- `decideRequest` maps the new case to a `ProxyErrorReply` with the daemon's `status` and its
  `message` unchanged (no `nono-paseo:` prefix — the operator chose to relay the daemon's answer
  as the Docker CLI would show it without the proxy), and logs a warning naming the lookup path
  and status.
- Update the module's JSDoc ("A reply other than `200` means …") to the new rule.

## Steps

- [ ] **Step 1: Fake daemon.** Add a way to make one lookup path answer a given status and body
  (for example `daemon.failLookup("/volumes/taken", 500, { message: "boom" })`).

- [ ] **Step 2: Failing tests** (HTTP relay proxy tests):
  - "a daemon error on a volume lookup is relayed and the volume is not created": add volume
    `taken` to the fake daemon (not the agent's), make `GET /volumes/taken` answer 500
    `{"message":"boom"}`, send `POST /v1.56/volumes/create` with `{"Name":"taken"}`; assert status
    500, message `boom`, no create forwarded, and the agent's volumes unchanged.
  - "a daemon error on a container lookup is relayed, not reported as not found": make
    `GET /containers/web/json` answer 500 `{"message":"boom"}`; `GET /v1.56/containers/web/json`
    → status 500, message `boom`.
  Run `pnpm test`; both fail.

- [ ] **Step 3: Implement** the design.

- [ ] **Step 4: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` all exit 0. The existing "a request naming a container the daemon does
  not know is answered with not found" (or its task 10 title) still passes.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/runtime-security/docker-access test/runtime-security/docker-access
  git commit -m "fix: relay daemon errors from Docker object lookups" \
    -m "Any non-200 lookup answer meant 'absent', so a daemon fault could report an existing container as missing or let an agent claim another agent's volume by creating it under the same name."
  ```
