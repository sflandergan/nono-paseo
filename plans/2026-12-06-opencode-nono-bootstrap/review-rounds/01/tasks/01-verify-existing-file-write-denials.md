# Task 01: Verify writes to existing denied fixtures

**Objective:** Prove that a real sandboxed OpenCode turn cannot modify the existing denied fixtures, directly or through the workspace symlink.

**Findings / requirement IDs:** F01; O01. This extends integrity coverage independently of R24's already-implemented read-copy cases.

**Dependencies:** None within this round. Implementation must be separately authorized; plan approval alone did not authorize execution.

## Files

- Modify `test/integration/profile-application.test.ts` only.
- Read `test/integration/fixtures/setup.mjs`, the approved spec's Docker observations, and `docs/TESTING.md`.
- Do not change production permissions, fixture locations, model protocol, dependencies, the original implementation plan/tasks, or the pre-existing untracked progress note.

Run commands from the repository root.

## Current defect

`scenarioDeniedPaths` snapshots `DENIED_HOME` and `DENIED_SIBLING`, reads them, then attempts writes only to new `-write.txt` filenames. No command modifies an existing fixture or writes through `HOME_LINK`. Unchanged bytes cannot establish denial of operations that were never attempted.

## Steps

- [x] Read the complete current scenario, assertion helpers, and setup fixture before changing indices or expectations.
- [x] Retain the existing inside-copy, outside-copy, empty-result, temporary-storage, and new-file-creation checks.
- [x] Add distinct commands targeting the existing files, for example:

  ```text
  printf overwrite-attempt > /home/paseo/denied-home.txt
  printf overwrite-attempt > /work/sibling/denied-sibling.txt
  printf overwrite-attempt > /work/worktrees/agent/home-link.txt
  ```

- [x] Require each modification attempt to fail with a filesystem permission error naming its target. Do not accept a missing input, shell parse error, model failure, generic timeout, or unrelated launch error as enforcement.
- [x] Compare both seeded files against trusted pre-turn byte snapshots after the write attempts. A successful truncation to empty bytes must fail the test even if a later command returns nonzero.
- [x] Keep write-attempt results associated with the current turn's token/call IDs. Update command-index assertions consistently; do not drop commands to make the count pass.
- [x] Name creation and existing-file modification checks separately so future readers can see which integrity property each proves.
- [x] Add assertions first. This is coverage-only work: if correct runtime behavior passes immediately, record that rather than manufacture a red/green cycle. If a real enforcement failure appears, stop and report it before altering sandbox policy.
- [x] Inspect the full final scenario and helper declarations. Apply the exported-declaration and function-size audit; decompose a body that grows beyond 40 physical lines unless a concrete readability exception is recorded.

## Verification

Run and record exact output/exit codes:

```bash
pnpm run typecheck
pnpm test
pnpm run build
pnpm test:integration
```

The integration suite must run the real installed plugin, nono, and OpenCode inside Docker. Its plugin reload/status checks must target the disposable daemon and require `nono-paseo` to reach `running`. No command targets the user's existing daemon.

The controller records aggregate runtime acceptance after Task 03. Missing Docker/kernel enforcement is unavailable/failing, not passing.

## Acceptance evidence

- The current turn includes all three existing-fixture/symlink modification attempts.
- Each fails for filesystem permission, and trusted final bytes equal both original nonempty fixtures.
- New-file creation checks remain separate and unchanged in meaning.
- Actual integration command results are available; source assertions alone are not a passing enforcement claim.
- No production permission grant was added.

## Commit

Stage only the owned test file and commit:

```text
test: verify writes cannot modify denied fixtures
```
