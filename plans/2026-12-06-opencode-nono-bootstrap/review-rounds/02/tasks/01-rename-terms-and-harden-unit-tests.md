# Task 01: Rename Paseo terms and harden unit tests

**Objective:** Replace the unaligned daemon/bridge terminology with Paseo external-contract and
effect names, and remove unclear, vacuous or unasserted unit-test coverage.

**Findings / requirement IDs:** F-N5, F-N6; R56, R57, R58, R59, R60, R61, R62, R63, R64, R65, R66;
O-N5, O-N6. Decision D2 (no glossary additions) and D4 (rename and harden in place).

**Dependencies:** None. Acceptance of this task precedes Task 02's integration rename and Task 03's
documentation rewrite.

## Files

- `src/runtime-security/profile-application/apply-profile.ts`
- `src/runtime-security/profile-application/bridge-directory.ts`
- `src/runtime-security/profile-application/directory-path.ts`
- `src/runtime-security/profile-application/nono.ts`
- `src/runtime-security/profile-application/scope.ts`
- `test/runtime-security/profile-application/*.test.ts`

Do not modify `test/integration/**`, `README.md`, `docs/**`, `AGENTS.md`, `spec.md`, `plan.md`, or
any review artifact.

## Naming contract (decision D2)

- Use `Paseo home` / `paseoHome` for the daemon home, aligned with the external `PASEO_HOME`
  variable. Rename `DAEMON_HOME_VARIABLE` to `PASEO_HOME_VARIABLE`, `readDaemonHome` to
  `readPaseoHome`, `resolveDaemonHome` to `resolvePaseoHome`, and local `daemonHome` variables.
  Error text and the diagnostic role `"daemon home"` become `"Paseo home directory"`.
- Use an effect name for the Paseo-generated directory: `generatedOpenCodeRuntimeDirectory`,
  `resolveGeneratedOpenCodeRuntimeDirectory`, `GENERATED_RUNTIME_PATH_SEGMENTS`, and diagnostic role
  `"generated OpenCode runtime directory"`.
- Use `read-only launch grant` instead of `bridge read grant` in test names and descriptions. Source
  phrases such as “read access only” remain where accurate.
- Keep the launch vector byte-for-byte unchanged: the argument array still contains
  `--read <directory>`, the `--allow` grants, and the `--` terminator. This is a naming task, not a
  behavior change.
- Do not add glossary entries and do not rename a workspace to a sandbox.

## Steps

- [ ] Read every owned file in full before editing. Record the current exported declarations and test names.
- [ ] Apply the naming contract to source identifiers, diagnostic roles, error messages and JSDoc. Keep contracts meaningful; do not manufacture filler documentation.
- [ ] Rename `apply-profile.test.ts:207` to “an agent whose provider is not OpenCode opens unmodified”; keep the pass-through assertions.
- [ ] Rename `apply-profile.test.ts:223` to “a provider id that only resembles opencode opens unmodified”; remove the inert invalid-home setup and assert the pass-through guarantee (or assert that the home is not read).
- [ ] Rename `apply-profile.test.ts:239` to “a missing Paseo home prevents an OpenCode launch” and apply the new home terminology throughout that file.
- [ ] Rename `apply-profile.test.ts:262` to “an invalid Paseo home prevents an OpenCode launch and is not created”; keep the non-creation assertion.
- [ ] Rename `apply-profile.test.ts:287` to “an agent-supplied Paseo home cannot change the read-only launch grant”; keep the `request.env` isolation assertion and remove the redundant follow-up assertion at `:309`.
- [ ] Rename `apply-profile.test.ts:490` to “a wrap set by an earlier hook or caller makes the OpenCode launch fail” and add one comment citing the public SDK hook-chain contract as the reachability reason.
- [ ] Rename `apply-profile.test.ts:512` to “re-applying the profile to an already-wrapped OpenCode request keeps the same wrap”; keep the equality assertion.
- [ ] Remove the assertion at `apply-profile.test.ts:216-217` that duplicates `deepEqual(result, request)`.
- [ ] Rename `directory-path.test.ts:60` to “a file path is rejected as not a directory”; keep the meaningful rejection assertion and leave the role in diagnostics only. Remove the vacuous `assert.ok(root)` at `:106`.
- [ ] Delete `nono.test.ts:111-124`: the digest-file test cannot fail because no source inspects digests.
- [ ] Rename `nono.test.ts:131` to “checking the official OpenCode profile runs nono profile show”; remove “without installing anything” from the test and from `nono.ts:31`'s JSDoc, replacing it with a claim the test actually establishes.
- [ ] Replace the three duplicated PATH/PASEO_HOME save-restore helpers (`nono.test.ts:101-113`, `apply-profile.test.ts:72-94`, `bridge-directory.test.ts:35-54`) with one shared helper under `test/runtime-security/profile-application/`, and update every call site. Preserve restoration on failure.
- [ ] Inspect complete final files. Apply the coding guide's changed-code audit: enumerate every changed exported declaration with path/line and note that no function-like body exceeds 40 physical lines; report the enumeration to the controller for the round audit (Task 04).
- [ ] Confirm no identifier or error message still uses “daemon home”, “bridge directory” or “bridge read grant”.

## Verification and acceptance evidence

Run task-local checks and record exact commands, exit codes and output:

1. A focused `node --test` invocation over the changed unit test files (use the runner form already supported by the repository; do not invent argument-forwarding syntax).
2. `pnpm run typecheck` — zero errors.
3. `pnpm test` — all tests pass; record the count.
4. Confirm through a text search that the launch vector still contains exactly one `--read` argument with the generated runtime directory, unchanged `--allow` grants, and no ancestor or daemon-home grant.

Do not run the build or integration gate here; Task 02 owns the full sequence after this task is
accepted.

## Commit

Stage only the owned source and unit-test files. Commit:

```text
refactor: rename Paseo home terms and harden unit tests
```
