# Task 03: Validate the normal daemon-home layout

**Objective:** Establish whether the installed plugin and Paseo/OpenCode bridge work with a daemon home outside the granted workspace and `/tmp`.

**Findings / requirement IDs:** F02; O02. This task also collects current aggregate evidence for the preceding code/test work.

**Dependencies:** Tasks 01–02. Read this round's F02 and verification baseline, the approved specification's trust boundary and Docker observations, `docs/TESTING.md`, and pinned public Paseo/OpenCode contracts.

## Files and ownership

- Modify `test/integration/profile-application.test.ts`.
- Create `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/01/evidence.md` with actual results only.
- Read `test/integration/Dockerfile`, its three fixture files, the runtime source, and current built artifact.
- Do not edit production source/permissions, add downloads to launch handling, change dependencies, rewrite the original implementation plan/tasks, or modify the pre-existing untracked progress note.

Run package commands from the repository root. Runtime commands execute only through the disposable Testcontainers environment, not the user's existing daemon.

## Evidence boundary

The present suite uses `/tmp/paseo-home` expressly to make the bridge accessible. A normal-layout failure is plausible, not yet demonstrated. This task must establish the result, not choose a security-policy workaround in advance.

## Steps

- [ ] Inspect the pinned daemon's actual generated bridge/config paths and pack 0.4.2 effective grants through trusted container-side inspection. Record paths and why they are or are not granted; do not substitute the specification's grant summary for actual policy.
- [ ] Change the acceptance layout to a private, test-user-owned daemon home outside the workspace and `/tmp`, such as `/home/paseo/.paseo`, after confirming it is outside effective pack grants. Keep it entirely inside the disposable container.
- [ ] Remove the comment presenting the granted `/tmp` home as the only supported bridge-loading solution. Keep daemon configuration, CLI `--home`, environment, log collection, and cleanup pointed at the selected home consistently.
- [ ] Retain actual OpenCode execution, plugin installation/reload/status, PID/ancestry association, allowed copying, denied reads/writes, symlink checks, reopening, missing-pack refusal, disable/re-enable, and cleanup scenarios.
- [ ] Confirm bridge functionality is present, not merely that the OpenCode server exists. Use the pinned supported bridge interface or observable provider/tool registration; do not replace the bridge or execute an unsandboxed substitute tool.
- [ ] Run the ordinary layout before attempting a policy change. If it cannot load a generated bridge/config dependency, capture the exact operation/path, effective grant evidence, and fatal/degraded behavior.
- [ ] On that failure, stop and report F02 as unresolved for `/brainstorm`: narrowly granting a required read path, relocating generated assets, or changing supported setup are design alternatives, not authorization. Do not move the daemon back under `/tmp`, grant the whole daemon home, or suppress the bridge failure to obtain green results.
- [ ] During a real successful turn, inspect the actual timeline producer shape and verify command exit results. The pinned protocol documents `detail.exitCode`, while the existing helper uses `metadata.exit`; verify rather than assume duplication. Confirm the offered shell tool name, provider normalization, and PID identity data. If a new concrete bug is discovered, report it for a separately approved task rather than silently expanding this one.
- [ ] Confirm the current artifact was built from the current source immediately before installation.
- [ ] Audit complete changed declarations/function bodies against the coding guide.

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

Record in the new evidence artifact:

- Date, reviewed/current commit, platform/kernel, exact image digests and tool/pack versions.
- Each exact command, exit code, result, and relevant bounded output.
- Selected daemon-home/bridge paths and effective policy evidence.
- Real tool-command results and trusted bytes for Task 01's existing-fixture/symlink writes.
- Dedicated-server ancestry, reopen identity/runtime turnover, prerequisite refusal without unsandboxed replacement, disable/re-enable, and cleanup observations.
- Actual timeline exit-code and identity-field observations, or explicit unverified status.
- Unavailable checks, accepted limitations with their approving actor, and unresolved failures.

Do not label Docker-on-macOS as native macOS verification. Do not manufacture a passing record if Docker/kernel enforcement is unavailable.

## Acceptance evidence

F02 is resolved only when the ordinary otherwise-ungranted daemon-home layout supports real bridge functionality and the sandboxed enforcement/lifecycle scenarios without an unapproved broader grant.

If that fails, preserve the concrete diagnosis and return **blocked on design reconciliation**. Evidence of failure is valuable, but not a completed compatibility fix. Do not commit a claim of passing acceptance or a policy workaround.

## Commit

After successful acceptance, stage only the owned test/evidence files and commit:

```text
test: exercise the normal Paseo daemon-home layout
```

If blocked, report the exact diff and evidence to the controller; do not claim the task accepted or commit a fabricated success record.
