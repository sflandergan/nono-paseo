# Review round 02 — BuildKit through per-agent Docker builders

> **For implementation agents:** Execute the tasks under `tasks/` in order. Each task file is
> self-contained.

## Review context

- **Reviewed:** PR #29, branch `feature/20-buildkit-docker-builders`. Base `origin/main` is
  `85e8577` and head is `3d5c816`. The working tree was clean. (The local `main` branch is stale;
  diff against `origin/main`.)
- **Authorities:** `plans/2026-12-16-buildkit-docker-builders/plan.md` and `spec.md`, ADR 0004,
  `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, and the Runtime Security glossary.
- **PR feedback:** 23 unresolved inline threads, no conversation comments; mapped below.
- **Review result:** no high or medium defects. Every approved item is a low-severity test
  quality, naming, assertion-precision, or code-clarity fix.
- **Test standard applied to every test in this round:** a test name states the situation and the
  behavior the system must show. When the reason is not visible from the code, a comment above the
  test says why the behavior matters. A test that only proves an internal step, when a
  system-level test already proves the outcome, is deleted instead of renamed.

## Approved fixes

1. **Taken name, explicit result, and adoption safety.** `createDockerBuilderContainer` returns
   `{ kind: "created", id }` or `{ kind: "name-conflict" }` instead of `null`. The cases where a
   container holds the Docker builder's name without being the plugin's builder move from the
   lookup layer to the provisioner, where the system behavior (the build is refused, the
   container is left alone) is observable.
2. **Delete five redundant tests** whose outcome a lower or system-level test already proves.
3. **Test wording:** apply the six names the operator suggested verbatim and reword the unclear
   tests.
4. **Rename `inertDockerBuilderFor`** to `nonProvisioningDockerBuilderFor`.
5. **Integration assertions:** `assertDockerRefused` checks the refusal reason, and
   `assertLaunchGrants` compares the whole write-grant list in one `deepEqual`.
6. **Integration idle time:** derive it from the measured scenario runtime, scale it ×10 on
   GitHub CI, and reword its comment.
7. **Upgrade-proof image test:** a Renovate or Dependabot digest bump must not fail any test.

## Fix strategy

Task 01 changes production code and the tests that depend on its result type, so it comes first.
Task 02 deletes tests before task 03 renames the survivors, so task 03 never edits a test that is
about to go. Task 04 is a mechanical rename across files task 03 does not touch. Tasks 05 and 06
change the integration suite; task 07 is independent and last. Verification for each task is its
focused test files, then `pnpm run typecheck`. After task 07 run the full gate:
`pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, and
`pnpm test:integration`.

## Tasks

| # | Task | Primary files | Task-local verification |
|---|---|---|---|
| 01 | [Explicit name-conflict result and adoption safety](tasks/01-name-conflict-result-and-adoption-safety.md) | `docker-builder-container.ts`, `docker-builder-provisioner.ts`, their two test files | `docker-builder-container.test.ts`, `docker-builder-provisioner.test.ts` |
| 02 | [Delete redundant Docker builder tests](tasks/02-delete-redundant-tests.md) | `docker-builders.test.ts`, `docker-builder-proxy.test.ts` | both files |
| 03 | [Clear up test wording](tasks/03-test-wording.md) | six unit test files | the files listed in the task |
| 04 | [Rename the non-provisioning Docker builder test helper](tasks/04-rename-non-provisioning-helper.md) | `proxy-test-support.ts` and its three importers | the proxy test suites |
| 05 | [Precise integration assertions](tasks/05-precise-integration-assertions.md) | `docker-refusal.ts`, `nono-policy.ts`, two scenarios | typecheck; integration in the final gate |
| 06 | [Idle time from measured runtime](tasks/06-idle-time-from-measured-runtime.md) | `container.ts`, `docker-builds.ts`, `docs/TESTING.md` | integration run |
| 07 | [Upgrade-proof image test](tasks/07-upgrade-proof-image-test.md) | `docker-builder-image.test.ts` | that file, then the full gate |

## Feedback mapping

| Feedback | Status |
|---|---|
| 4989016448 (`docker-builder-container.test.ts:54`, why a taken name is `null`) | task 01 |
| 4989017987 (`docker-builder-container.test.ts:66`, unclear intent) | task 01 (cases move to the provisioner with the behavior and reason stated) |
| 4989026000 (`docker-builder-provisioner.test.ts:73`, "gets one …") | task 03 |
| 4989027158 (`docker-builder-provisioner.test.ts:84`, unclear intent) | task 03 |
| 4989028749 (`docker-builder-provisioner.test.ts:126`, suggested name) | task 03 |
| 4989044862 (`docker-builders.test.ts:95`, make it two tests) | task 03 |
| 4989048187 (`docker-builders.test.ts:122`, unclear) | task 02 (deleted: `docker-access.test.ts` proves archive removes the builder) |
| 4989050307 (`docker-builders.test.ts:130`, unclear) | task 02 (deleted: `docker-access.test.ts` proves archive during provisioning removes the builder) |
| 4989052960 (`docker-builders.test.ts:173`, "reported") | task 03 |
| 4989054643 (`docker-builders.test.ts:187`, suggested name) | task 03 |
| 4989056391 (`daemon-version-and-reachability.test.ts:11`, sloppy name) | task 04 |
| 4989060034 (`docker-builder-proxy.test.ts:39`, unclear) | task 02 (deleted: only an inspect provisions; `:23` and `:32` cover the trigger) |
| 4989062057 (`docker-builder-proxy.test.ts:56`, suggested name) | task 03 |
| 4989066087 (`docker-builder-proxy.test.ts:98`, repeated test) | task 02 |
| 4989068010 (`proxy-test-support.ts:126`, sloppy name) | task 04 |
| 4989070235 (`container-create-policy.test.ts:492`, suggested name) | task 03 |
| 4989073794 (`agent-docker-objects-file.test.ts:300`, unclear) | task 03 |
| 4989085302 (`apply-profile.test.ts:612`, suggested name) | task 03 |
| 4989088346 (`plugin-entrypoint.test.ts:239`, suggested name) | task 03 |
| 4988999429 (`docker-refusal.ts:13`, imprecise) | task 05 |
| 4989011176 (`nono-policy.ts:122`, two assert styles) | task 05 |
| 4988990581 (`container.ts:103`, 20 s idle time) | task 06 |
| 4975811643 (task 03 plan file, test that only the pinned image is pulled) | Existing tests already prove the pull list is exactly the pinned image (`docker-builder-image.test.ts` "…only the pinned image is pulled", `docker-builder-provisioner.test.ts` first test). Task 07 makes the image test survive automated digest upgrades. No new test; a reply is drafted for separate approval. |

## Deferred, outside this round

- **Stale running builder after a failed removal.** Archiving cancels the idle countdown and then
  removes the builder; if the daemon refuses the removal, the builder keeps running until the next
  plugin start removes it. Operator decision: accept this (option A).
- **Reserved builder name.** An agent can create its own container under its Docker builder's
  name (`name` is unrestricted in the create policy). The spec accepts this: the build fails
  harmlessly. A denial of such creates is a different feature and is not part of this round.
- **Idle countdown firing during provisioning.** The countdown is not cancelled when `provision()`
  starts; buildx retries a stopped builder, so the impact is limited and unverified.
- **Replies on the PR** (the pinned-image remark and any others) need separate approval.
