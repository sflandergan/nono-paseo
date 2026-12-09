# Task 03: Validate the normal daemon-home layout

**Objective:** Verify the approved bridge read grant with a real ordinary-layout turn, bridge integrity checks, and retained enforcement/lifecycle scenarios.

**Findings / requirement IDs:** F02; O02. This task also collects current aggregate evidence for the preceding code/test work.

**Dependencies:** Accepted Tasks 01–02, then Task 05's bridge-grant implementation. Read this round's F02 decision and verification baseline, the approved specification's generated-bridge and trust-boundary sections, existing failure evidence, `docs/TESTING.md`, and pinned public Paseo/OpenCode contracts. Task 03 is currently blocked, not accepted; resume only after Task 05.

## Files and ownership

- Modify `test/integration/profile-application.test.ts`.
- Append fresh actual results to `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/01/evidence.md`; preserve the dated failed ordinary-layout run and workaround baseline.
- Read `test/integration/Dockerfile`, its three fixture files, the runtime source, and current built artifact.
- Do not edit production source/permissions, add downloads to launch handling, change dependencies, rewrite the original implementation plan/tasks, or modify the pre-existing untracked progress note.

Run package commands from the repository root. Runtime commands execute only through the disposable Testcontainers environment, not the user's existing daemon.

## Evidence boundary

The first attempt changed the suite from `/tmp/paseo-home` to `/home/paseo/.paseo` and demonstrated an actual `EACCES` reading the generated v2 bridge's `package.json`. That uncommitted test diff and `evidence.md` are retained. The maintainer subsequently approved exactly `--read <canonical-daemon-home>/runtime/opencode`, with trusted path resolution and no ancestor grant. Task 05 implements that decision before this task resumes.

Do not rewrite the failed run as success, discard the existing integration diff, or treat the workaround baseline as ordinary-layout acceptance. The initial stop-for-design instruction was followed; the approved amendment supersedes that block only after implementation. New dependencies or broader permissions still require a new decision.

## Steps

- [x] Inspect the pinned daemon's actual generated bridge/config paths and pack 0.4.2 effective grants through trusted container-side inspection. Record paths and why they are or are not granted; do not substitute the specification's grant summary for actual policy.
- [x] Retain the private, test-user-owned `/home/paseo/.paseo` acceptance layout outside the workspace, `/tmp`, and effective pack grants. Confirm the bridge is not already covered by any read/write grant; keep everything inside the disposable container.
- [x] Remove the comment presenting the granted `/tmp` home as the only supported bridge-loading solution. Keep daemon configuration, CLI `--home`, environment, log collection, and cleanup pointed at the selected home consistently.
- [x] Retain actual OpenCode execution, plugin installation/reload/status, PID/ancestry association, allowed copying, denied reads/writes, symlink checks, reopening, missing-pack refusal, disable/re-enable, and cleanup scenarios.
- [x] Confirm bridge functionality is present, not merely that the OpenCode server exists. Use the pinned supported bridge interface or observable provider/tool registration; do not replace the bridge or execute an unsandboxed substitute tool.
- [x] Preserve the existing pre-change ordinary-layout failure as the regression evidence. Run the fresh artifact after Task 05; capture the actual launch vector with `--read` for only the canonical generated bridge directory. Do not preinstall a managed bridge under OpenCode configuration.
- [x] After agent creation materializes the v2 package, select its small real `package.json` asset from the trusted driver and seed a fresh sentinel inside the daemon home but outside `runtime/opencode`. Before the probe turn, prove the same unconfined test user can read/write the asset, create/remove a new file beside it, and read the sentinel. Restore original asset bytes and remove the probe before sending the sandbox probe turn.
- [x] During a real OpenCode turn, read the selected asset successfully into the granted worktree and compare actual bytes from the trusted driver.
- [x] Attempt to overwrite that existing bridge asset and create a fresh file in its generated directory. Require nonzero tool exits and permission errors; compare original bytes and require the new file absent from the trusted driver. Keep these probes distinguishable from ordinary denied-home fixture checks.
- [x] Attempt to read the daemon-state sentinel into the worktree. Require a permission error, nonzero exit, an empty result, and unchanged sentinel bytes. This proves the integration fix did not grant the whole daemon home.
- [x] If the bridge still fails or a new required dependency is denied, capture its exact operation/path and effective policy, then stop for further design reconciliation. Do not add a grant, relocate assets, return to `/tmp`, or suppress the failure to obtain green results.
- [x] During a real successful turn, inspect the actual timeline producer shape and verify command exit results. The pinned protocol documents `detail.exitCode`, while the existing helper uses `metadata.exit`; verify rather than assume duplication. Confirm the offered shell tool name, provider normalization, and PID identity data. If a new concrete bug is discovered, report it for a separately approved task rather than silently expanding this one.
- [x] Confirm the current artifact was built from the current source immediately before installation.
- [x] Audit complete changed declarations/function bodies against the coding guide.

## Verification

Run:

```bash
pnpm run typecheck
pnpm test
pnpm run build
pnpm test:integration
```

Inside that disposable daemon the suite must execute:

```text
paseo plugin reload nono-paseo --home <container-daemon-home> --json
paseo plugin ls --home <container-daemon-home> --json
```

Require the exact `nono-paseo` plugin to reach `running`, then complete the real sandboxed OpenCode enforcement/lifecycle scenarios. `running` alone is not enforcement proof.

Append a separately dated run section to the existing evidence artifact; do not overwrite its historical status:

- Date, reviewed/current commit, platform/kernel, exact image digests and tool/pack versions.
- Each exact command, exit code, result, and relevant bounded output.
- Selected canonical daemon-home/bridge paths, actual `--read` argument, and effective policy evidence, including absence of overlapping read/write grants in the ordinary fixture.
- Bridge registration and read result, modification/creation denials with trusted bytes/absence checks, and unrelated daemon-state read denial.
- Real tool-command results and trusted bytes for Task 01's existing-fixture/symlink writes.
- Dedicated-server ancestry, reopen identity/runtime turnover, prerequisite refusal without unsandboxed replacement, disable/re-enable, and cleanup observations.
- Actual timeline exit-code and identity-field observations, or explicit unverified status.
- Unavailable checks, accepted limitations with their approving actor, and unresolved failures.

Do not label Docker-on-macOS as native macOS verification. Do not manufacture a passing record if Docker/kernel enforcement is unavailable.

## Acceptance evidence

F02 is resolved only when the ordinary daemon-home layout supports real bridge functionality, bridge read success and modification/creation denial, unrelated daemon-state denial, and all retained enforcement/lifecycle scenarios with exactly the approved additional bridge read grant.

Read-only assertions apply to this fixture because its canonical bridge path is outside all effective read/write grants. `--read` is additive and does not promise write denial when a user's daemon home overlaps the workspace, `/tmp`, or an upstream read/write grant. Do not add production policy rewriting or overlap rejection in this test task.

If that fails, preserve the concrete diagnosis and return **blocked on design reconciliation**. Evidence of failure is valuable, but not a completed compatibility fix. Do not commit a claim of passing acceptance or a policy workaround.

## Commit

After successful acceptance, stage only the owned test/evidence files and commit:

```text
test: exercise the normal Paseo daemon-home layout
```

If blocked, report the exact diff and evidence to the controller; do not claim the task accepted or commit a fabricated success record.
