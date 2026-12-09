# Task 02: Refactor the integration suite into modules

**Objective:** Split the 1,722-line integration monolith into focused modules, document its fixtures
and embedded programs, and close the verified correctness gaps without weakening any enforcement
observation.

**Findings / requirement IDs:** F-N4; R48, R49, R50, R51, R52, R53, R54, R55; O-N2, O-N3, O-N4.
Decision D1 (full modular refactor); terminology follows decision D2 within this owned area.

**Dependencies:** Task 01 accepted, so source names and the exact launch vector are stable.

## Files

- `test/integration/profile-application.test.ts` — become a thin orchestrator.
- New focused modules under `test/integration/` (for example `support/`, `fixtures/`, `scenarios/`).
- `test/integration/fixtures/model-server.mjs`
- `test/integration/fixtures/setup.mjs`
- `test/integration/Dockerfile`
- `test/integration/fixtures/opencode.json` only if a correctness fix requires it.

Do not modify `src/**`, unit tests, `README.md`, `docs/**`, `AGENTS.md`, `spec.md`, `plan.md`, or any
review artifact.

## Steps

- [ ] Read all owned files in full and map the current nine subtests, helpers, interfaces and embedded scripts. Preserve every required observation from the testing authority.
- [ ] Split the monolith: shared environment/container setup, command and result helpers, turn scenarios, and the top-level orchestration each live in their own module. Keep helpers small and free of duplication; remove the duplicated disabled/re-enabled turns and duplicated nono-ancestor predicates.
- [ ] Add a top-of-file JSDoc to `model-server.mjs` and `setup.mjs` stating the file's purpose, inputs and outputs. Rename `decodePlan` to an effect name such as `decodeScriptedTurnPlan` and `completionFor` to `scriptedCompletion`; document both.
- [ ] Explain “legacy builder” where it is used in the Dockerfile, or remove the redundant repeated explanation while keeping the volume-write caveat at the top of the file. Make the image default to the unprivileged `paseo` user after staging; verify the suite still passes with the existing `.withUser("paseo")`.
- [ ] Replace the two undocumented inline `String.raw` programs with documented fixture files (or add a JSDoc block above each constant that states purpose, invocation and expected output). Do not introduce a lint dependency; the point is clear, reviewable code.
- [ ] Scope bridge registration to the current turn: record the agent/turn token with tool names in the model server, and require the current turn's tool list to contain the generated Paseo bridge tools. Turn `logBridgeLoad` from a diagnostic into an assertion that the generated bridge path loaded inside the sandbox.
- [ ] Remove the unused `tool-results.jsonl` output and its writer.
- [ ] Replace the substring policy checks with parsed JSON path containment: reject a parent grant such as `/home/paseo`, not only strings containing `.paseo`. Keep the trusted-driver probes as the stronger enforcement evidence.
- [ ] In the disable/enable scenario, wait for archived servers to exit before asserting that no nono ancestor remains, as the missing-pack scenario already does.
- [ ] Choose one exit-code field: the pinned producer populates `metadata.exit`, so assert that field, remove the unused `detail.exitCode` collection, and add one comment explaining the producer-shape reason. Do not add both as independent assertions without evidence.
- [ ] Apply decision D2 naming inside integration code: `Paseo home`/`PASEO_HOME` and generated-runtime-directory/read-only-grant terms. Keep launch arguments unchanged.
- [ ] Report to the controller that the testing guide must not claim install-time status verification; status is asserted after reload and listing. The documentation task owns that correction.
- [ ] Inspect every changed declaration and function body against the coding guide; decompose anything over 40 physical lines and report the enumeration with paths and lines.

## Verification and acceptance evidence

Run the full repository baseline in order and record exact commands, exit codes, versions and output:

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run build` — rebuild immediately before integration.
4. `pnpm test:integration` — must pass every subtest; no enforcement check skipped.
5. Inside the disposable daemon: `paseo plugin install /fixtures/plugin --home /home/paseo/.paseo --json`, `paseo plugin reload nono-paseo --home /home/paseo/.paseo --json`, `paseo plugin ls --home /home/paseo/.paseo --json`; require the exact plugin `enabled: true, status: "running"` after reload and listing; complete a real sandboxed turn.

Docker/kernel unavailability fails or marks the gate unavailable; it never becomes a successful skip.
Append the dated result to this round's evidence artifact, preserving the earlier blocked-run record.

## Commit

Stage only `test/integration/**`. Commit:

```text
refactor: split and harden the integration suite
```
