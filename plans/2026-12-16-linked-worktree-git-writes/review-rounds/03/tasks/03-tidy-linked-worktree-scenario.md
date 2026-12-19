# Task 3 — Tidy the linked-worktree integration scenario

**Objective:** Rename the integration step whose title no assertion proves, remove the reftable
probe, and replace the stale "bounded" probe names.

**Findings:** F2, F5, F7 (integration part).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none.

## Files

- Modify: `test/integration/profile-application.test.ts`
- Modify: `test/integration/scenarios/linked-worktree-git.ts`

## Context

- `profile-application.test.ts` registers the step
  `"a linked worktree agent can record git history without writing shared git configuration"`. The
  scenario no longer asserts anything about shared git configuration (the design now lets the agent
  write it, as accepted in ADR 0002), so the title promises a property nothing proves.
- `linked-worktree-git.ts` ends with `recordReftableProbe`, a diagnostic that records whether the
  image git can create a reftable repository. Its comment says a sandboxed reftable commit "is
  covered by unit tests only", but no test under `test/` mentions reftable. The probe only mattered
  while `reftable/` was granted as a separate subdirectory; the whole git common directory is now
  one grant. Operator decision D5: remove it.
- The probe values still say "bounded": `fileName` `bounded-git-${token}.txt`, `content`
  `bounded git write ${token}`, `commitMessage` `fixture: bounded git write ${token}`.

## Steps

- [x] **Rename the step.** In `profile-application.test.ts` change the title to
  `"a linked worktree agent can add and commit, and git status succeeds"`. Check that no other file
  names the old title (`grep -rn "without writing shared git configuration" test docs README.md`).

- [x] **Remove the reftable probe.** In `linked-worktree-git.ts`:
  - delete the `await recordReftableProbe(t, environment, probe.token);` call;
  - delete the `recordReftableProbe` function and its JSDoc;
  - in the scenario's header JSDoc remove "; whether the image git supports reftable is a
    diagnostic" and end the sentence after "stays unreadable";
  - keep the `execInContainer` import: `trustedGitHead` still calls it. Confirm with
    `grep -n "execInContainer" test/integration/scenarios/linked-worktree-git.ts`;
  - `grep -n -i "reftable" test/integration -r` must print nothing afterwards.

- [x] **Rename the probe values.** In `createLinkedGitProbe` use
  `fileName: \`linked-git-${token}.txt\``, `content: \`linked git write ${token}\``,
  `commitMessage: \`fixture: linked git write ${token}\``. Check nothing else in `test/` depends on
  the old strings (`grep -rn "bounded-git\|bounded git" test` must print nothing afterwards).

- [x] **Run:** `pnpm run format && pnpm run typecheck && pnpm run format:check && pnpm build &&
  pnpm test:integration` → all exit 0; the integration suite reports the renamed step passing.
  Docker must be available; if it is not, stop and report the exact command and exit code instead
  of skipping.

- [x] **Audit:** apply the changed-code audit in `docs/CODING_GUIDELINES.md` to
  `linked-worktree-git.ts`: list each changed exported declaration (`scenarioLinkedWorktreeGit`) with
  path and line, each changed function body over 40 lines (none expected), and its purpose, section
  order, and size (about 210 lines after the removal).

- [x] **Commit:** `test: drop the reftable probe and unproven step title (#3)` — only the two files
  above. No `Co-Authored-By` line.
