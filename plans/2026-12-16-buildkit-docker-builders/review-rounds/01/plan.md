# Review round 01 — BuildKit through per-agent Docker builders

> **For implementation agents:** Execute the tasks under `tasks/` in order. Each task file is
> self-contained.

## Review context

- **Reviewed:** PR #29, branch `feature/20-buildkit-docker-builders`. Base `origin/main` is
  `85e8577` and head is `079a379`. The working tree was clean.
- **Authorities:** `plans/2026-12-16-buildkit-docker-builders/plan.md` and `spec.md`, ADR 0004,
  `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, and the Runtime Security glossary.
- **PR feedback:** 26 unresolved inline threads; mapped below.

## Approved findings

| ID | Severity | Finding |
|---|---|---|
| F1 | medium | Archiving an agent while its Docker builder is being provisioned leaves the builder running with no idle stop, and can rewrite the deleted objects file. |
| F2 | medium | `DOCKER_CONFIG` is set for launches but is missing from the spec, plan, and ADR 0004 (operator decision: keep it and document it). |
| F3 | low | An idle stop that is still in progress can kill a build that a new inspect has just let through. |
| F4 | low | A container that holds the Docker builder name but is not recorded makes provisioning fail with a 409 on every inspect (operator decision: adopt it if it is ours). |
| F5 | low | `docker buildx create` ignores Paseo's abort signal and runs outside the 30 s hook budget. |
| F6 | low | `DockerBuilderContainerState.image` and `buildxDirectoryFor` pass validated values as plain `string`. |
| F7 | low | `ApplyProfileOptions.docker?: … \| null` and `buildxDirectory?:` express "absent" two ways. |
| F8 | low | buildx setup code (`writeBuildxDefinition`) lives in the general Docker access module. |
| F9 | low | `watchDockerBuilderConnection` hides its exec-start check, so the call site reads as if every upgrade is watched. |
| F10 | low | `dockerBuilderContainerBody` is exported only for tests, and two tests cover the same body. |
| F11 | low | "Reviewed configuration" wording is vague. |
| F12 | low | An idle override above 2³¹−1 ms is reduced to 1 ms by `setTimeout`. |
| D3 | decision | Rename `DockerAccessOpening` to `AgentLaunchDockerAccess`. |

## Fix strategy

The two concurrency fixes come first (task 01) and are followed by recovery of a builder whose
record was lost (task 02). The small local cleanups follow: tests and wording, the idle-override
bound, and the exec-watch call site (tasks 03–05). Moving buildx setup into `docker-builder/` and
bounding it (task 06) comes before the rename and absent-value change that touch the same call
sites (task 07). The value-object changes (task 08) run once the files they touch are settled.
Documentation of `DOCKER_CONFIG` (task 09) is last.

Verification for each code task is its focused tests, then `pnpm run typecheck`. After task 08,
run the full gate: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, and
`pnpm test:integration`. Task 09 is documentation only.

## Tasks

| # | Task | Findings | Primary files | Task-local verification |
|---|---|---|---|---|
| 01 | [Docker builder lifecycle races](tasks/01-docker-builder-lifecycle-races.md) | F1, F3 | `docker-builder/docker-builders.ts`, `docker-builder-idle-watchdog.ts`, `agent-docker-objects-removal.ts` | `docker-builders.test.ts`, `docker-builder-idle-watchdog.test.ts`, `docker-access.test.ts` |
| 02 | [Adopt our Docker builder holding its name](tasks/02-adopt-docker-builder-holding-name.md) | F4 | `docker-builder-provisioner.ts`, `docker-builder-container.ts`, `fake-docker-daemon.ts`, `spec.md` | `docker-builder-provisioner.test.ts`, `docker-builder-container.test.ts` |
| 03 | [Docker builder container tests and wording](tasks/03-docker-builder-container-tests.md) | F10, F11 | `docker-builder-container.ts`, `docker-builder-container.test.ts` | `docker-builder-container.test.ts` |
| 04 | [Bound the idle override](tasks/04-bound-idle-override.md) | F12 | `docker-builder-idle-watchdog.ts` | `docker-builder-idle-watchdog.test.ts` |
| 05 | [Watch exec connections at the call site](tasks/05-exec-watch-at-call-site.md) | F9 | `upgrade-request-relay.ts` | `docker-builder-proxy.test.ts`, proxy suites |
| 06 | [buildx builder definition in the Docker builder module](tasks/06-buildx-definition-in-docker-builder.md) | F8, F5 | `buildx-builder-definition.ts`, `docker-access.ts` | `buildx-builder-definition.test.ts`, `docker-access.test.ts` |
| 07 | [Agent launch Docker access](tasks/07-agent-launch-docker-access.md) | D3, F7 | `docker-access-opening.ts` → `agent-launch-docker-access.ts`, `apply-profile.ts`, `nono.ts` | `apply-profile.test.ts`, `nono.test.ts`, `plugin-entrypoint.test.ts` |
| 08 | [Docker builder value objects](tasks/08-docker-builder-value-objects.md) | F6 | new `docker-image-reference.ts`, `docker-builder-image.ts`, `docker-builder-container.ts`, `buildx-builder-definition.ts` | `docker-builder-*.test.ts`, then the full gate |
| 09 | [Document DOCKER_CONFIG](tasks/09-document-docker-config.md) | F2 | `spec.md`, `plan.md`, ADR 0004, `docs/features/docker-access.md` | none (docs only) |

## Feedback mapping

| Feedback | Status |
|---|---|
| 4987377335 (`docker-builder-container.ts:18`, image value object) | F6 → task 08 |
| 4987379835 (`docker-builder-container.ts:29`, why exported) | F10 → task 03 |
| 4987374032 (`docker-builder-container.ts:11`, "reviewed") | F11 → task 03 |
| 4987401351 (`upgrade-request-relay.ts:201`, move check to caller) | F9 → task 05 |
| 4987408584 (`docker-access-opening.ts:1`, naming) | D3 → task 07 |
| 4987418362 (`docker-access.ts:145`, buildx internals misplaced) | F8 → task 06 |
| 4987372047 (`buildx-builder-name.ts:1`, merge into definition file) | Not fixed (operator decision D4): the Docker request policy imports the name, and merging would make it depend on a module that deletes files and runs `docker`, against "dependencies point one way". A reply will be drafted for separate approval. |
| 4975811643 (task 03 plan, test only the pinned image is pulled) | Already covered by `docker-builder-image.test.ts` ("an image the daemon has under another tag or digest does not count…"); no task. |
| 18 outdated plan-file threads (4960936500, 4969873002, 4975793165, 4975801405, 4975815847, 4978154665, 4978167937, 4978179178, 4978193616, 4978259693, 4978270039, 4978273204, 4978278596, 4978363064, 4978379970, 4978389435, 4978399321, 4978402556) | Addressed by `b21f696` and later commits ("ensurer" → provisioner, idle stopper → watchdog, no "arming"; the `[pipeline]` prefix is the existing suite convention); no task. |

## Deferred, outside this round

- Concurrent openings of one agent racing on deleting and recreating the buildx directory: the impact is unverified, because it depends on whether Paseo opens one agent twice concurrently.
- The integration check that buildx retries for at least 15 s pins buildx's own timing; it is optional hardening.
- The posted reply for D4 needs separate approval.
