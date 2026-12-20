# Spec: Docker daemon proxy accepts current Docker CLI image-list and legacy-build parameters

Issue: [#35](https://github.com/sflandergan/nono-paseo/issues/35)

## Goal

Make the two standard requests the Docker 29 CLI sends through the Docker daemon
proxy succeed, without widening the Docker request policy beyond the legacy
builder posture of ADR 0003 and ADR 0004:

- `docker images` currently fails with
  `nono-paseo: unknown parameter "manifests" is not allowed`.
- `docker build` on the legacy-builder fallback currently fails with
  `nono-paseo: unknown parameter "version" is not allowed`.

Both failures were reproduced live in a sandboxed agent served by the enabled
plugin, and the exact wire values were captured by pointing the CLI at a fake
daemon socket:

```text
GET  /v1.56/images/json?manifests=1
POST /v1.56/build?dockerfile=Dockerfile&t=probe-test&version=1
```

(The `version=1` request is sent by the classic-builder client when the buildx
plugin is not visible in the sandbox or `DOCKER_BUILDKIT=0`. The client's API
version is negotiated down to the Reviewed Docker API version, 1.56, by the
existing `_ping` cap.)

Acceptance criteria:

- `GET /images/json` with `manifests=1` is allowed and forwarded to the daemon
  with the parameter unchanged.
- `POST /build` with `version=1` is allowed and forwarded to the daemon with
  the parameter unchanged.
- `POST /build` with any other `version` value (including `2` and the empty
  string) is denied by the Docker request policy as `forbidden` with the
  reason `version must be one of "1"`.
- Every other currently denied parameter stays denied, including the daemon
  BuildKit session parameters on `POST /build` (`remote`, `session`,
  `outputs`, `cgroupparent`).
- In a fresh sandboxed agent after plugin reload: `docker images` lists images
  and the minimal `FROM scratch` `docker build` from #35 completes.

## Non-goals

- buildx or compose CLI plugin visibility inside the sandbox. That is handled
  separately (host-side builder provisioning in
  `buildx-builder-definition.ts`, environment injection in `apply-profile.ts`)
  and is not changed by this spec.
- `version=2`, i.e. builds executed by the daemon's own BuildKit through
  `POST /build`. ADR 0004 refuses the daemon's `/grpc` and `/session` routes
  and sends BuildKit builds to the agent's Docker builder instead; admitting
  `version=2` here would reopen that path.
- Changing the Reviewed Docker API version (still 1.56). The current CLI sends
  both parameters at the negotiated 1.56 version (captured above); the policy
  simply omitted them.
- Auditing other routes or fields against newer Docker API versions. Only the
  two reproduced parameters change.
- Documentation changes. The capability statements in
  `docs/features/docker-access.md` ("advertises at most the reviewed Docker API
  version (1.56) and only the legacy builder") remain accurate. No new ADR:
  this executes ADR 0003/0004 as written.

## Architecture

Both rules live in the Docker route policy that already owns them,
`src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`,
following `docs/CODING_GUIDELINES.md` (one domain concept per module; no new
module, type, or glossary term):

- `image-list` route (`GET /images/json`): add
  `manifests: unrestricted` beside `all`, `filters`, `shared-size`, and
  `digests`. This mirrors the existing `image-inspect` route, which already
  admits `manifests` unrestricted (added for the parameters `docker compose`
  sends). The value is a display flag on a list the agent may already request;
  it names no Docker object and cannot reach host resources, which is the
  stated criterion for `unrestricted` in `docker-field-policy-expressions.ts`.
  The daemon rejects unparseable boolean spellings itself, as it already does
  for the sibling parameters.
- `image-build` route (`POST /build`): add `version: oneOf(["1"])` to
  `imageBuildParameters`, reusing the existing `oneOf` field-policy expression
  from `docker-field-policy-expressions.ts` (already used for constrained
  values such as network `Driver`/`Scope`). Only the legacy builder version is
  admitted; the parameter is forwarded unchanged when admitted.

No changes to the proxy relay, version negotiation, forwarding, or any other
route policy.

## Data flow

Unchanged pipeline in `docker-request-policy.ts` / `request-fields.ts`:

1. `readRequestIn` checks each query parameter name against the route's
   Docker field policies. `manifests` and `version` are now known names on
   their routes, so the unknown-parameter denial no longer fires for them.
2. `reviewQueryFields` reviews every value. `manifests` passes unrestricted.
   `version` passes only for the exact string `1`; each repeated value is
   reviewed separately, so `version=1&version=2` is denied on the second
   value. Case-variant names (e.g. `Manifests`) remain unknown and denied.
3. `forwardQueryFields` re-emits admitted parameters in their original order.
4. The relay forwards the request to the daemon at the negotiated API version
   (at most the Reviewed Docker API version, 1.56).

An absent `version` behaves exactly as today (no parameter forwarded); only
clients that send it — the legacy-builder CLI path — are affected.

## Error handling

- `version` other than `1`: denied `forbidden`, reply reason
  `version must be one of "1"`, surfaced to the client as the daemon error
  response through the existing denial path (403). No daemon contact occurs.
- `manifests` values the daemon cannot parse: forwarded unchanged and refused
  by the daemon, matching the existing sibling boolean parameters.
- No new failure modes are introduced for any other route.

## Testing expectations

Unit tests in
`test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`,
using the existing fixtures:

- Image-list forwarding test includes `manifests=1` and asserts it reaches
  the forwarded query.
- Image-build forwarding test includes `version=1` and asserts it is forwarded.
- New denial test: `version=2` (and empty `version`) denied `forbidden` with
  the `oneOf` reason, not as an unknown parameter.
- The existing "parameters outside the listed set are rejected" test removes
  `version` from its unknown-parameter list and keeps `remote`, `session`,
  `outputs`, and `cgroupparent` denied as unknown.
- Route-policy denial test for the repeated pair `version=1&version=2`: the
  second value is reviewed separately and denied, per `reviewQueryFields`.

Verification baseline (AGENTS.md): `pnpm run typecheck`, `pnpm test`, and
`pnpm run format:check`.

Live validation with the enabled plugin: reload the plugin, open a fresh
sandboxed agent, and run the #35 repro — `docker images` succeeds and the
minimal `FROM scratch` build completes. Also confirm a direct
`POST /build?...&version=2` request to the proxy socket is refused.

## Rollout and migration notes

Policy-only change: no state, configuration, or data migration. The updated
policy applies to agents opened after the plugin is reloaded or restarted;
already-running proxies keep the previous policy until then (existing Paseo
lifecycle behavior). Rollback is a plain revert.

## UI Design

```text
ui-design: not-required
```

Backend-only Docker request policy change: no screen, user flow, layout,
interaction, user-visible state, responsive behavior, or accessibility
behavior changes.

## Open questions

None. The buildx/compose visibility observation in #35 is explicitly out of
scope (separate handling, see Non-goals) and does not block this fix.
