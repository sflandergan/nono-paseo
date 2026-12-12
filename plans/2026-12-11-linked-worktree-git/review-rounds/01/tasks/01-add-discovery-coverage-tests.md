# Task 01 — Add discovery coverage tests

**Objective:** Add three unit tests for already-implemented discovery behavior that no test pins: a relative back-link path, a dangling `commondir` symlink, and only one of the two git directories lying inside the worktree directory.

**Finding:** T (review of PR #16; spec criterion 3 "and/or").

**Dependencies:** none. Run this task before task 02 so the rename is guarded.

## Files

- Modify: `test/runtime-security/profile-application/git-directory.test.ts`

## Context

`git-directory.test.ts` builds a linked worktree under a temp directory with `createLinkedWorktreeFixture`:
`fixture.scope` (worktree directory, `<root>/agent`), `fixture.directory` (git directory, `<root>/main/.git/worktrees/agent`), `fixture.commonDirectory` (`<root>/main/.git`). `linkWorktree(scope, directory)` writes the `.git` file, and `HEAD`, `gitdir`, `commondir` (`../..`) in the git directory. `assertDiscovery(t, cases, expected)` runs each `{ situation, arrange }` against a fresh fixture. `grantsBoth` and `grantsNothing` are the expected-value helpers. Test names state the triggering situation and expected behavior in domain terms (no code identifiers, change history).

These tests characterize existing behavior, so they pass on first run; Step 4 proves the dangling-symlink test can fail.

## Steps

- [ ] **1. Relative back-link.** In the test `"a linked worktree is granted its git directories"`, add this case after the symbolic-link case (before the closing `],` of the cases array):

```ts
      {
        situation: "the git directory's path back to the worktree is relative",
        arrange: async (fixture) => {
          await writeFile(join(fixture.directory, "gitdir"), "../../../../agent/.git\n", "utf8");
        },
      },
```

(From `<root>/main/.git/worktrees/agent`, `../../../../agent/.git` is `<root>/agent/.git`, the worktree's `.git` file.)

- [ ] **2. Dangling `commondir` symlink.** In the test `"a git directory lacking git's worktree structure grants nothing"`, add this case after the last case:

```ts
      {
        situation: "the commondir entry is a dangling symbolic link",
        arrange: async (fixture) => {
          await rm(join(fixture.directory, "commondir"));
          await symlink(join(fixture.root, "missing-target"), join(fixture.directory, "commondir"));
          await mkdir(join(fixture.directory, "objects"), { recursive: true });
          await mkdir(join(fixture.directory, "refs"), { recursive: true });
        },
      },
```

(The git directory gets `objects/` and `refs/` so that wrongly treating the dangling link as "no `commondir` file" would grant the git directory instead of nothing.)

- [ ] **3. One git directory inside the worktree directory.** Add after the test `"git directories inside the workspace are not granted"`:

```ts
test("only the git common directory is granted when the git directory is inside the workspace", async () => {
  await withFixture(async (fixture) => {
    const worktreesFolder = await resolveDirectoryPath(
      join(fixture.commonDirectory, "worktrees"),
      "workspace directory",
    );
    await linkWorktree(worktreesFolder, fixture.directory);

    assert.deepEqual(await resolveGitReadDirectories(worktreesFolder), [fixture.commonDirectory]);
  });
});
```

(The worktree directory is the `worktrees/` folder, so the git directory `worktrees/agent` lies inside it and the common directory does not; `linkWorktree` rewrites `.git` and the back-link for this worktree directory.)

- [ ] **4. Run and prove the symlink test discriminates.**
  - `node --test test/runtime-security/profile-application/git-directory.test.ts` — all pass.
  - Mutation check: in `src/runtime-security/profile-application/git-directory.ts`, temporarily change `resolveGitCommonDirectory`'s first line from `entryExists(gitDirectory, "commondir")` to `isPlainFile(gitDirectory, "commondir")`; re-run the focused test and confirm exactly the dangling-symlink case fails; **revert the source change** (`git diff --stat` must show only the test file).
  - `pnpm run typecheck` and `pnpm test` pass.

- [ ] **5. Commit** (test file only).

Commit message: `test: pin relative back-link, dangling commondir, and partial in-workspace discovery`
