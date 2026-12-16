# Task 2 — Tighten git discovery unit tests

**Objective:** Isolate the reftable present/absent cases, drop a vacuous assertion, and cover
untested discovery failure branches. Tests only; no production change.

**Findings:** O1, O2, O4.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 1 (uses the
`worktree: "linked" | "main"` discriminant).

## Files

- Modify: `test/runtime-security/profile-application/git-directory.test.ts`
- Modify: `test/runtime-security/profile-application/nono.test.ts`

## Context

`git-directory.test.ts` has a fixture (`withFixture`, `GitFixture` with `root`, `scope`,
`directory` = git directory, `commonDirectory`, `objectsDirectory`, `refsDirectory`), a
table-driven helper `assertDiscovery(t, cases, expected)`, and expectations
`discoversLinkedWorktree(fixture)` (objects + refs only) and `discoversNothing`. The default
fixture is a linked worktree with `objects/` and `refs/` but no `logs/` or `reftable/`.

## Steps

- [ ] **O1 — split the reftable test.** Replace the test titled
  "a linked worktree's logs and reftable directories are discovered after objects and refs"
  (~line 344) with three tests, each using `assert.deepEqual` on the full result:
  1. "a linked worktree's logs directory is discovered after objects and refs" — create only
     `logs`; expect `[objects, refs, logs]`.
  2. "a linked worktree's reftable directory is discovered after objects and refs" — create only
     `reftable`; expect `[objects, refs, reftable]`.
  3. "logs and reftable directories are discovered in fixed order after objects and refs" —
     create `reftable` first, then `logs`; expect `[objects, refs, logs, reftable]`.

  The reftable-absent case is test 1 (no `reftable` directory → not listed); state that in a
  one-line comment above test 1.

- [ ] **O2 — drop the vacuous check.** In `nono.test.ts` (~line 401), delete
  `assert.equal(launch.includes("--write"), false);` — the builder has no `--write` flag and the
  preceding `deepEqual` on the full vector already pins the arguments.

- [ ] **O4 — add failure cases.** Add these entries to the case table of the test
  "a git directory lacking git's worktree structure yields no git directories" (~line 292),
  expecting `discoversNothing`:

  ```ts
  {
    situation: "the commondir file names a missing directory",
    arrange: async (fixture) => {
      await writeFile(join(fixture.directory, "commondir"), `${join(fixture.root, "missing")}\n`, "utf8");
    },
  },
  {
    situation: "the commondir file is empty",
    arrange: async (fixture) => {
      await writeFile(join(fixture.directory, "commondir"), "\n", "utf8");
    },
  },
  {
    situation: "the git common directory's objects entry is a regular file",
    arrange: async (fixture) => {
      await rm(join(fixture.commonDirectory, "objects"), { recursive: true });
      await writeFile(join(fixture.commonDirectory, "objects"), "not a directory\n", "utf8");
    },
  },
  {
    situation: "the git common directory's refs entry is a regular file",
    arrange: async (fixture) => {
      await rm(join(fixture.commonDirectory, "refs"), { recursive: true });
      await writeFile(join(fixture.commonDirectory, "refs"), "not a directory\n", "utf8");
    },
  },
  ```

  Add to the back-pointer test's case table (~line 269, the test whose cases cover "no
  back-pointer" and "back-pointer names a different workspace"), expecting `discoversNothing`:

  ```ts
  {
    situation: "the back-pointer is empty",
    arrange: async (fixture) => {
      await writeFile(join(fixture.directory, "gitdir"), "\n", "utf8");
    },
  },
  ```

  Import `writeFile` from `node:fs/promises` if not already imported. Match the surrounding
  formatting; `pnpm run format` may be used to reflow.

- [ ] **Confirm the new cases are meaningful:** temporarily change `hasFolders` in
  `git-directory.ts` to skip the `isDirectory()` check, run
  `node --test test/runtime-security/profile-application/git-directory.test.ts`, and confirm the two
  "regular file" cases fail; revert the change (`git diff src` must be empty afterwards).

- [ ] **Run:** `pnpm run typecheck && pnpm test && pnpm run format:check` → all exit 0.

- [ ] **Commit:** `test: isolate reftable discovery and cover git discovery failures (#3)` —
  only the two test files. No `Co-Authored-By` line.
