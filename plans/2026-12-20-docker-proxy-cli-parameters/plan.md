# Docker daemon proxy accepts current Docker CLI image-list and legacy-build parameters Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** Make the two standard requests the Docker 29 CLI sends through the Docker daemon proxy succeed — `GET /images/json?manifests=1` and the legacy-builder `POST /build?...&version=1` (issue #35) — without widening the Docker request policy beyond the legacy builder posture of ADR 0003 and ADR 0004.

**Architecture:** Both parameters are admitted in the Docker route policies that already own their routes, in `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`. The `image-list` route gains `manifests: unrestricted`, mirroring the existing `image-inspect` route. The `image-build` route gains `version: oneOf(["1"])` in its parameter table, reusing the existing constrained-value field-policy expression. No proxy relay, version negotiation, forwarding, or other route policy changes; no new module, type, or glossary term.

**Tech Stack:** TypeScript (Node test runner, `node --test` over `.ts` tests), pnpm scripts (`typecheck`, `test`, `format`, `format:check`).

## Global Constraints

Copied from the approved spec (`plans/2026-12-20-docker-proxy-cli-parameters/spec.md`); every task's requirements implicitly include this section.

- `GET /images/json` with `manifests=1` is allowed and forwarded to the daemon with the parameter unchanged.
- `POST /build` with `version=1` is allowed and forwarded to the daemon with the parameter unchanged.
- `POST /build` with any other `version` value (including `2` and the empty string) is denied by the Docker request policy as `forbidden` with the reason `version must be one of "1"`.
- Every other currently denied parameter stays denied, including the daemon BuildKit session parameters on `POST /build` (`remote`, `session`, `outputs`, `cgroupparent`).
- The Reviewed Docker API version stays 1.56; no change to version negotiation.
- `version=2` stays refused: the daemon's `/grpc` and `/session` routes remain refused per ADR 0004, and BuildKit builds keep going through the agent's Docker builder.
- No documentation changes and no new ADR: the capability statements in `docs/features/docker-access.md` ("advertises at most the reviewed Docker API version (1.56) and only the legacy builder") remain accurate.
- No changes to buildx or compose CLI plugin visibility inside the sandbox, and no audit of other routes or fields against newer Docker API versions; only the two reproduced parameters change.
- Rollout is policy-only with no state, configuration, or data migration; the updated policy applies to agents opened after the plugin is reloaded or restarted, and rollback is a plain revert.

## Domain model

Terms from the Runtime Security glossary (`docs/contexts/runtime-security/CONTEXT.md`) implemented by this plan, and the modules that implement them:

| Glossary term | Module / type implementing it in this plan |
|---|---|
| Docker route policy | `image-list` and `image-build` entries in `imageRoutePolicies` (`src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`) |
| Docker field policy | The reused `unrestricted` (`docker-field-policy-expressions.ts:16`) and `oneOf` (`docker-field-policy-expressions.ts:33-41`) expressions, applied as query-parameter policies |
| Docker request policy | Unchanged pipeline (`docker-request-policy.ts`, `request-fields.ts:101-115` `reviewQueryFields`) that now admits the two parameter names on their routes |
| Reviewed Docker API version | Unchanged at 1.56; forwarded requests keep the `/v1.56/...` paths asserted in the tests |
| Docker daemon proxy | Unchanged; it applies the updated Docker request policy to agents opened after reload |

Value objects introduced: none. The plan reuses the existing field-policy expressions and introduces no new module, type, or glossary term; `manifests` and `version` are Docker wire parameter names (protocol text), not new domain concepts.

## Docs used

- Approved spec: `plans/2026-12-20-docker-proxy-cli-parameters/spec.md` (issue #35)
- `docs/agents/planner.md`, `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`, `docs/contexts/README.md`
- `docs/contexts/runtime-security/CONTEXT.md` (glossary)
- `docs/adr/index.md`, `docs/adr/0003-docker-access-through-filtering-proxy.md`, `docs/adr/0004-buildkit-through-per-agent-docker-builders.md`
- `docs/features/index.md`, `docs/features/docker-access.md`
- `docs/LOGGING.md` (no logging rules stated; this plan adds no logging), `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`, `AGENTS.md`
- Source and tests read for exact current state: `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`, `src/runtime-security/docker-access/request-policy/docker-field-policy-expressions.ts`, `src/runtime-security/docker-access/request-policy/request-fields.ts`, `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`, `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts`, `package.json`

UI design preflight: the spec's `## UI Design` section carries the marker `ui-design: not-required`, which matches the backend-only content (Docker request policy change; no screen, flow, layout, interaction, or user-visible state changes). No UI-design artifacts, preview scenarios, or ui-integration evidence are planned.

## Verification baseline

Per the spec and `AGENTS.md`, code changes require, in order:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
```

Task-local verification uses the focused test file command (27 tests at plan start; 29 after Task 02):

```bash
node --test test/runtime-security/docker-access/request-policy/image-route-policies.test.ts
```

Acceptance live validation (spec, after both tasks land, the plugin is reloaded, and a fresh sandboxed agent is opened) is specified step-by-step in Task 02's final step: `docker images` lists images, the minimal `FROM scratch` legacy build completes, and a direct `POST /build?...&version=2` request to the proxy socket is refused with `forbidden` and the reason `version must be one of "1"`. If the reload/live environment is unavailable to the implementer, report it as unavailable with the exact blocker; never claim it passed.

## Task overview

| # | Task | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|---|
| 01 | Allow the image-list `manifests` parameter | `GET /images/json?manifests=1` is forwarded unchanged | `image-route-policies.ts`, `image-route-policies.test.ts` | Focused test file (27 tests), `pnpm run typecheck`, `pnpm run format:check` | [tasks/01-allow-image-list-manifests.md](tasks/01-allow-image-list-manifests.md) |
| 02 | Allow only the legacy-builder `version` on image builds | `POST /build` admits `version=1` only; every other value is denied `forbidden` | `image-route-policies.ts`, `image-route-policies.test.ts` | Focused test file (29 tests), full verification baseline, live validation in a fresh sandboxed agent | [tasks/02-allow-legacy-build-version.md](tasks/02-allow-legacy-build-version.md) |

Tasks run in order: Task 02 builds on Task 01's committed state of the same two files.
