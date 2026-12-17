# Task 2 — Return null when git directories are not discovered

**Objective:** Make `resolveGitDirectories` return `GitDirectories | null` ("discovery found
nothing usable") and convert to the optional `gitDirectories?` launch input at the boundary in
`apply-profile.ts`, following the absent-values guideline from Task 1.

**Findings:** F3 (PR thread 4959325201).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 1 (the guideline this
task applies).

## Files

- Modify: `test/runtime-security/profile-application/git-directory.test.ts`
- Modify: `src/runtime-security/profile-application/git-directory.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts`

## Context

Inside `git-directory.ts` the lookup helpers (`resolveGitDirectory`, `resolvePointedDirectory`,
`readFirstLine`, `resolveSharedGitHistoryDirectory`) return `null`, but the discovery functions
return `undefined`, so `classifyWorktree` reads `if (gitCommonDirectory === null) { return undefined; }`.
Under the guideline (`docs/CODING_GUIDELINES.md`, "Absent values"), "found nothing usable" is
`null`. `BuildNonoLaunchCommandInput.gitDirectories` stays optional (`gitDirectories?:
GitDirectories`): there `undefined` means "not supplied", exactly as for `dockerProxySocketPath`.
`apply-profile.ts` converts, as it already does for Docker
(`options.dockerDaemonProxySocket ?? undefined`). No behavior changes: the launch vector for every
case is identical.

`nono.ts` needs no change. The `undefined` use in `linksBack`
(`(await readFirstLine(...))?.trim()` then `pointer === undefined`) is optional chaining over a
`null` result; make the `null` case explicit instead of relying on `undefined`.

## Steps

- [x] **Update the tests first.** In `git-directory.test.ts`:
  - change the `assertDiscovery` parameter type
    `expected: (fixture: GitFixture) => GitDirectories | undefined` to
    `GitDirectories | null`;
  - change `const discoversNothing = (): undefined => undefined;` to
    `const discoversNothing = (): null => null;`.

  Run `node --test test/runtime-security/profile-application/git-directory.test.ts`. Expected:
  the discovery-failure cases fail (`undefined` is not `null` under `assert.deepEqual`). Confirm
  the failures are exactly those cases before continuing.

- [x] **Return `null` from discovery.** In `git-directory.ts`:
  - `resolveGitDirectories`: return type `Promise<GitDirectories | null>`; the `catch` returns
    `null`; in its JSDoc replace "yields `undefined` instead of an error" with "yields `null`
    instead of an error".
  - `discoverGitDirectories` and `classifyWorktree`: return type `Promise<GitDirectories | null>`;
    every `return undefined;` becomes `return null;` (lines `72`, `75`, `78`, `120`, `124`, `132`,
    `135`, `138` in the pre-change file; the conditional at `118-120` becomes
    `? { worktree: "main", gitDirectory } : null`).
  - `linksBack`: replace
    ```ts
    const pointer = (await readFirstLine(gitDirectory, "gitdir"))?.trim();
    if (pointer === undefined || pointer === "") {
      return false;
    }
    ```
    with
    ```ts
    const pointer = (await readFirstLine(gitDirectory, "gitdir"))?.trim() ?? "";
    if (pointer === "") {
      return false;
    }
    ```
    (a missing or unreadable file and an empty pointer are both "no usable pointer").
  - Re-read the file: no `undefined` should remain except inside type or comment text that
    describes optional chaining. `grep -n "undefined" src/runtime-security/profile-application/git-directory.ts`
    should print nothing, or only that.

- [x] **Convert at the boundary.** In `apply-profile.ts`, change
  `const gitDirectories = await resolveGitDirectories(scope);` to
  `const gitDirectories = (await resolveGitDirectories(scope)) ?? undefined;`. Leave the
  `applyProfile` JSDoc as is (Task 3 rewraps it).

- [x] **Run:** `pnpm run typecheck && pnpm test && pnpm run format:check` → all exit 0; the
  discovery-failure cases now pass with `null`.

- [x] **Commit:** `refactor: return null when git directories are not discovered (#3)` — only the
  three files above. No `Co-Authored-By` line.
