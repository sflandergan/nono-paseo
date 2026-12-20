# Review-Fix Round 01: Docker proxy CLI parameters (#35)

> **For implementation agents:** Execute this round from the files under `tasks/`.

## Review context

- Reviewed: PR [#42](https://github.com/sflandergan/nono-paseo/pull/42), branch `tidy-elk` against `main` (merge-base `f720b97`, head `87a4c00`), committed changes only.
- Approved scope: `plans/2026-12-20-docker-proxy-cli-parameters/spec.md` and `plan.md`.
- Result: no defects. The implementation matches the spec (`manifests: unrestricted` on `image-list`, `version: oneOf(["1"])` on `image-build`), and every spec test expectation has a matching test.

## Approved findings

| ID | Source | Finding | Approved fix |
|---|---|---|---|
| F1 | Inline thread `4995045987` (sflandergan: "Where is the positive test for version 1?") | `version=1` is only covered inside the bundled `[image-build] listed parameters are forwarded` test (`image-route-policies.test.ts:181-187`), whose name does not mention `version`, so the coverage is hard to find. Optional improvement, not a defect. | Add one dedicated test that sends only `version=1` and asserts it is forwarded unchanged. |

## Fix strategy

Test-only change in `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`. No source changes. The bundled forwarding test stays unchanged. The new test passes immediately because the behavior already exists; it is a coverage-discoverability fix, not a behavior change.

## Task overview

| # | Task | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|---|
| 01 | Add a dedicated `version=1` forwarding test | `POST /build?version=1` is asserted forwarded unchanged by a test named for that behavior | `image-route-policies.test.ts` | Focused test file (30 tests), then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check` | [tasks/01-add-version-one-forwarding-test.md](tasks/01-add-version-one-forwarding-test.md) |

## Finding mapping

| Finding / comment | Task or status | Reason |
|---|---|---|
| F1 / thread `4995045987` | Task 01 | Operator approved a dedicated test (D1, option b). |
| Live validation (plan Task 02 Step 6: fresh sandboxed agent runs `docker images` and a `FROM scratch` build, plus a direct `POST /build?version=2` refusal against the proxy socket) | Deferred outside this round's fix scope | Operator chose to run it before merge. It needs a plugin reload and a fresh sandboxed agent, so it is an operator-run pre-merge step, not a code task. It stays unverified until run. |
| Missing recorded `typecheck` / `test` / `format:check` results for earlier commits | Not a defect; covered by this round's own verification | Task 01 runs the baseline. |

## Verification baseline

Per `AGENTS.md`, in order: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`. Report any command that cannot run as unavailable with the exact command and exit code.
