# Task 3 — Tidy discovery test names and comment wrapping

**Objective:** Make one discovery test's name match its assertion, remove one vacuous assertion,
and rewrap two JSDoc paragraphs whose lines run past the wrap width. No behavior change.

**Findings:** F4, F5.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 2 (same files; apply
this task on top of its commit).

## Files

- Modify: `test/runtime-security/profile-application/git-directory.test.ts`
- Modify: `test/runtime-security/profile-application/nono.test.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts`

## Steps

- [x] **F4 — rename the main-worktree discovery test.** In `git-directory.test.ts`, the test at
  line 167 is titled
  `"a git directory without a commondir file is discovered as its own git common directory"`
  but asserts only `{ worktree: "main", gitDirectory: fixture.directory }`; a main worktree result
  has no git common directory field. Rename it to
  `"a git directory without a commondir file is discovered as a main worktree"`. Do not change the
  body.

- [x] **F4 — drop the vacuous assertion.** In `nono.test.ts`, the test
  `"the OpenCode launch vector keeps each path as one literal argument"` asserts
  ```ts
  assert.equal(
    launch.includes("--read"),
    true,
    "the launch must grant the OpenCode runtime directory read access",
  );
  ```
  before a `deepEqual` of the whole vector against `buildExpectedLaunchVector(...)` and a
  `grantedDirectories` check. The `deepEqual` already proves the `--read` grant, so remove the
  `includes("--read")` assertion and keep the other two.

- [x] **F5 — rewrap the `buildNonoLaunchCommand` JSDoc.** In `nono.ts`, the paragraph beginning
  "The nono executable is found on the daemon `PATH`…" has an over-long line
  (`each as one literal argument, plus bounded grants for the git directories outside the scope and, when one is`).
  Rewrap the whole paragraph to the file's 100-column comment width without changing its words.

- [x] **F5 — rewrap the `applyProfile` JSDoc.** In `apply-profile.ts`, the paragraph that begins
  "Only openings of a supported provider are changed." has uneven wrapping after the git-grant
  sentences (for example the short line ending `a Paseo home without an` followed by
  `OpenCode runtime directory, …`). Rewrap that paragraph to 100 columns without changing its
  words.

- [x] **Run:** `pnpm run typecheck && pnpm test && pnpm run format:check` → all exit 0, same test
  count as before Task 3.

- [x] **Commit:** `test: name main worktree discovery and rewrap launch comments (#3)` — only the
  four files above. No `Co-Authored-By` line.
