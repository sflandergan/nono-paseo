# Task 05: Grant generated bridge reads

**Objective:** Allow ordinary-layout OpenCode launches to read Paseo's generated bridge without granting other daemon state.

**Findings / requirement IDs:** F02; O02; approved F02 design amendment dated 2026-12-09.

**Dependencies and order:** Tasks 01–02 are accepted. Execute this task next, then resume Task 03 for final acceptance, then Task 04. Numbers preserve existing task identities, not execution order. Implementation still requires separate authorization.

Read the approved specification's “Generated OpenCode bridge access” section, this round's F02 decision and `evidence.md`, `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, and the Runtime Security glossary before implementation. The evidence records an actual blocked run, not passing ordinary-install compatibility.

## Files and ownership

- Create `src/runtime-security/profile-application/bridge-directory.ts`.
- Create `test/runtime-security/profile-application/bridge-directory.test.ts`.
- Modify `src/runtime-security/profile-application/apply-profile.ts`.
- Modify `src/runtime-security/profile-application/nono.ts`.
- Modify `src/runtime-security/profile-application/directory-path.ts` only to add explicit daemon-home and bridge-directory diagnostic roles to the existing constrained type.
- Modify `test/runtime-security/profile-application/apply-profile.test.ts` and `test/runtime-security/profile-application/nono.test.ts`.
- Read, but do not modify or stage, the existing uncommitted `test/integration/profile-application.test.ts`; Task 03 owns it.
- Do not change dependencies, permissions/configuration, the plugin entrypoint, scope selection, installed skills, historical tasks, or the pre-existing untracked `progress.md`.
- Do not edit the historical failure evidence. Return command results to the controller; Task 03 owns appending fresh aggregate evidence.

Run package commands from the repository root. Application/runtime commands target only the disposable container daemon.

## Required behavior

The launch vector becomes:

```text
<absolute-nono> run --silent --profile nolabs-ai/opencode
  --workdir ROOT --allow ROOT --allow /tmp --read BRIDGE --
```

`ROOT` and `BRIDGE` are validated canonical directories, serialized as separate literal arguments. Paseo still appends its command and owns lifecycle. No other grant is added.

For covered OpenCode requests only:

1. Read `process.env.PASEO_HOME` in the trusted plugin process. Require a nonempty absolute value. Never read the home from `request.env`, workspace configuration, or metadata. No default, relative resolution, or tilde expansion.
2. Resolve the existing daemon home with `resolveDirectoryPath`; allow a symlinked home.
3. Join the canonical home with `runtime/opencode`, resolve that existing directory with the same constructor, and require canonical equality with the joined path. Reject a redirect of either generated path component that changes this location. Do not create the directory or grant its parent.
4. Return only the validated bridge directory from the small resolver. Pass scope and bridge directory to `buildNonoLaunchCommand` in a readonly named-input object; retain the separate cancellation options and private argument constructor. Both directory fields must require `DirectoryPath`, not raw strings.
5. Propagate contextual path errors with safe corrective actions: use a standard Paseo launcher with the actual absolute home, repair the generated runtime layout, or remove a redirect. Never retry with wider permissions or unsandboxed execution.

Paseo 0.18.2 creates the generated parent during provider initialization before plugins start. The v2 digest leaf is created later, after the hook; do not enumerate hashes or require that leaf in the resolver. A directory grant covers all generated versions and atomic file replacement.

The read grant is additive. Do not implement policy parsing, deny-rule rewriting, or rejection of a home merely because it overlaps the workspace, `/tmp`, or upstream read/write grants. Such layouts do not gain a read-only guarantee.

## Test-first steps

- [x] Add observable failing assertions to the existing owning-layer tests first: the launch lacks `--read`, and the hook currently ignores a missing/invalid daemon home. Verify these intended failures before introducing a new module; missing-import failures are not TDD evidence.
- [x] Create the small bridge resolver and its filesystem tests. Use private fixtures below `${TMPDIR:-/tmp}/nono-paseo/`, mode 0700, and clean up only those fixtures.
- [x] Cover a custom absolute home with spaces/metacharacters, a symlinked home, and an existing generated parent with no v2 digest leaf.
- [x] Cover missing/empty/relative/tilde home input, missing/file/unresolvable directories, a redirected `runtime` parent, and a redirected `opencode` directory. Assert contextual rejection and that missing paths were not created. Do not rely on file permissions that the test user can bypass.
- [x] Implement the resolver and extend only the diagnostic roles needed by the existing directory constructor. Do not introduce a second path type or unchecked cast factory.
- [x] Wire the resolver into `applyProfile` after provider selection, preserving scope validation and unrelated fields. Non-OpenCode requests must still pass through even when daemon-home environment is absent or invalid.
- [x] In hook fixtures, set and restore the actual plugin-process environment around each operation. Include an agent `request.env.PASEO_HOME` pointing elsewhere and prove it cannot choose the grant. Avoid a new production environment-injection API and serialize tests that mutate process environment.
- [x] Update nono fixtures and the single exact vector assertion with validated scope/bridge inputs. Assert `--read BRIDGE`, unchanged `--allow ROOT`/`--allow /tmp`, literal argument boundaries, and no daemon-home/ancestor grant.
- [x] Update the existing compile-time contract test to reject unchecked strings in each named directory field. Do not count an unrelated argument-shape error as proof of the directory contract.
- [x] Retain prerequisite refusal, cancellation/timeouts, wrap conflict/equality, provider selection, workspace/standalone selection, and unrelated-field preservation coverage.
- [x] Audit every changed exported declaration and every changed function-like body over 40 physical lines against the coding guide; report corrections or concrete exceptions.

## Verification

Run the focused tests after their files exist:

```bash
node --test test/runtime-security/profile-application/bridge-directory.test.ts
node --test test/runtime-security/profile-application/nono.test.ts
node --test test/runtime-security/profile-application/apply-profile.test.ts
pnpm run typecheck
pnpm test
pnpm run build
pnpm test:integration
```

The existing ordinary-layout integration diff is retained as a verification input, not adopted or staged by this task. The suite must reload/list exact plugin `nono-paseo` against its disposable daemon and complete a real sandboxed turn. No existing-user-daemon commands. Docker/kernel unavailability remains unavailable/failing, not a skipped success.

Record intended test failures, actual command exits, versions, and the real ordinary-layout result in the implementation report. A passing existing suite is not final F02 closure: resumed Task 03 must add and pass the new bridge integrity/daemon-state assertions.

## Acceptance evidence

- Only `runtime/opencode` receives the added `--read`; no installer, asset copy, ancestor grant, or configuration mutation.
- Validated typed paths flow from trusted daemon environment to the literal launch vector.
- Invalid/missing/redirected paths fail without creation, permission widening, or unsandboxed fallback.
- Custom homes and symlinked daemon homes work; agent-supplied environment cannot choose the read grant.
- Typecheck, unit, build, and current ordinary-layout integration results are reported honestly, including container reload/status and a real sandboxed turn.
- The controller resumes Task 03 for fresh final acceptance; neither this task nor plugin `running` alone closes F02.
- R28 remains separately unresolved.

## Commit

Stage only the owned production/unit-test files, not the pre-existing integration diff or progress/evidence files:

```text
fix: grant reads of Paseo-generated OpenCode bridge assets
```
