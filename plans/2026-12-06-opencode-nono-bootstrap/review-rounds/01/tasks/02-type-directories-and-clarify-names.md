# Task 02: Carry validated directories and clarify names

**Objective:** Replace internal directory strings with a validated path type while adopting the maintainer's naming and parameter-role requests.

**Findings / requirement IDs:** F03, F04; R25, R27, R29, R30, R31, R32, U04.

**Dependencies:** Task 01 is the execution order; this task does not own its integration changes. Read this round's F03/F04, `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, and the Runtime Security glossary.

## Files

- Create `src/runtime-security/profile-application/directory-path.ts`.
- Create `test/runtime-security/profile-application/directory-path.test.ts`.
- Modify `src/runtime-security/profile-application/apply-profile.ts`.
- Modify `src/runtime-security/profile-application/nono.ts`.
- Modify `src/runtime-security/profile-application/scope.ts`.
- Modify the matching `apply-profile.test.ts`, `nono.test.ts`, and `scope.test.ts` files under `test/runtime-security/profile-application/`.
- No package/config change, new dependency, entrypoint change, glossary/ADR edit, installer, or production test-injection API.

Run commands from the repository root.

## Contracts and boundaries

Node's standard `PathLike` is `string | Buffer | URL`; it does not represent an already-validated canonical directory. Introduce one small project-owned `DirectoryPath` type, not a filesystem framework.

- The constructor resolves an absolute existing path, verifies it is a directory, and returns its canonical path with the distinct type.
- Transfer the existing canonical-directory behavior rather than rewrite it: retain missing/file/relative/permission errors and useful target context.
- The type proves validation at construction only. It does not promise that later filesystem changes are impossible or replace OS enforcement.
- Raw SDK paths are converted at the launch-handling boundary. Internal containment and nono scope arguments accept the directory type, not arbitrary strings.
- Use a readonly named-input object for workspace/requested directory selection and containment roles; do not invent separate agent/workspace domain hierarchies merely to distinguish positions.
- Strings remain appropriate at the external SDK and executable-argument boundaries. Do not broaden grants or introduce shell interpolation.

## Steps

- [ ] Write constructor/containment contract tests first using real private temporary directories. Test canonical aliases/symlinks, a file in place of a directory, missing paths, relative input, an outside sibling sharing a textual prefix, and an inside child named `..cache`.
- [ ] Move existing owning-layer validation cases into `directory-path.test.ts` where appropriate instead of duplicating them at every layer.
- [ ] Add a compile-time assertion in included test source that an unchecked `string` cannot enter the internal directory API. Establish the failure against the existing string-based API before adding the distinct type; a missing module/import does not count. Keep the final assertion against the new typed API. Use the existing typecheck command, not another runner or dependency.
- [ ] Implement the minimal distinct type and validated constructor in `directory-path.ts`. Use a private brand or equally small opaque representation; do not export an unchecked cast factory.
- [ ] Replace the generic `label: string` diagnostic parameter with an explicit constrained role such as `"agent working directory" | "workspace directory"`, named `directoryRole`.
- [ ] Rename the private `resolveAttachedWorkspaceDirectory` helper to `resolveWorkspaceDirectory`. Continue reading the attached workspace via `context.paseo.workspaces.ref(id).refresh()` and its `workspaceDirectory` descriptor property; standalone agents still have no attached workspace.
- [ ] Canonicalize request/workspace inputs at this boundary, then call a typed scope selector. Preserve existing fail-closed outside-workspace behavior and unrelated request fields.
- [ ] Rename `resolveProfileScope` to `resolveWorkspaceScope`. Its contract explicitly states that a workspace supplies scope and a standalone agent uses its requested directory. Use typed named inputs and return `DirectoryPath`.
- [ ] Make containment accept only validated directories with explicit scope/candidate roles.
- [ ] Rename exported `prepareNonoLaunch` to `buildNonoLaunchCommand` and its options type consistently. Keep its discovery, installed-profile check, cancellation, timeout, and error behavior; the new name must not hide those effects.
- [ ] Keep private `buildNonoArguments` as the literal argument constructor. Accept a typed directory scope, preserve each argument boundary, and keep the exact argument-vector assertion only at the nono owning layer.
- [ ] Update nono test fixtures to create real existing scope directories before constructing `DirectoryPath`, including the spaces/metacharacters case. Do not bypass the constructor with type assertions to retain invalid fixtures.
- [ ] Update imports/call sites and retain tests for provider pass-through, local/worktree/standalone selection, conflicting/identical wraps, prerequisite failures, and cancellation.
- [ ] Review complete final files for meaningful exported contracts, no filler JSDoc, no newly invented domain language, and every changed function-like body over 40 lines.

## Test-first and verification sequence

Use the existing focused runner after files exist:

```bash
node --test test/runtime-security/profile-application/directory-path.test.ts
node --test test/runtime-security/profile-application/scope.test.ts
node --test test/runtime-security/profile-application/nono.test.ts
node --test test/runtime-security/profile-application/apply-profile.test.ts
pnpm run typecheck
pnpm test
pnpm run build
```

Record the intended type/behavior failure before implementation, then the passing result. Existing filesystem checks being moved need no fabricated behavioral regression. The controller performs current-artifact integration acceptance in Task 03, including plugin reload/status and a real sandboxed turn in the disposable daemon.

## Acceptance evidence

- Unchecked SDK strings cannot enter the internal containment/launch-scope API without construction.
- Constructor tests preserve canonicalization/rejection behavior; runtime scope and argument grants are unchanged.
- R25's `resolveWorkspaceDirectory`, R27's `buildNonoLaunchCommand`, and R29's `resolveWorkspaceScope` declarations/imports are present.
- No generic diagnostic `label: string` remains.
- Exact vectors are not duplicated at orchestration layers.
- Exported contracts and function-size audit identify every changed declaration/body and any justified exception.
- No automatic pack installation, dependency, or permission widening is included.

## Commit

Stage only the owned source/unit-test files and commit:

```text
refactor: carry validated directories through profile application
```
