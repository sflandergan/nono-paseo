# Publish the plugin on npm: Review-Fix Round 01

**Review context:** PR #61, `main` (709a325) to `c70aa68`, with a clean working tree. Reviewed
against the spec, Tasks 01-05, and ADR 0012. The PR had no comments or review threads.

**Approved findings:**

- **F2 (low):** `docs/RELEASING.md` lacks the commands for the first manual stage and for installing
  the staged tarball, so a maintainer cannot release from that file alone as Task 05 requires.
- **F3 (low):** the spec requires a notice for every bundled package, but each test bundles only one.
  A collector that stops after the first package would pass.
- **F4 (low):** `test/integration/support/container.ts` grew from 287 to 346 lines and now also packs
  and validates the npm package. `docs/CODING_GUIDELINES.md` asks for one concern per file and a split
  or justification above about 250 lines.
- **O1 (optional hardening):** `scripts/check-release-tag.mjs` compares an unresolved path with a real
  path to detect direct execution. Through a symlinked directory the check would not run and the
  script would exit 0. The current release workflow does not trigger this.

**Fix strategy:** Four independent tasks, one per finding. No production code under `src/` and no
workflow file changes. Only Task 04 changes behaviour, and it adds a regression test.

**File tree:**

```text
docs/
└─ RELEASING.md (modified)
scripts/
└─ check-release-tag.mjs (modified)
test/packaging/
├─ package-contents.test.mjs (modified)
└─ release-tag.test.mjs (modified)
test/integration/support/
├─ container.ts (modified)
└─ npm-package.ts (new)
```

**Verification baseline:** `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
and `pnpm test:integration`, in that order. The integration suite needs Docker; where it is
unavailable, report that and rely on a green CI `integration` job. That job is skipped while PR #61
is a draft.

| Done | Task | Objective | File |
|---|---|---|---|
| [x] | 01 Complete the release commands | A maintainer can stage by hand and install the staged tarball from `docs/RELEASING.md` alone | [tasks/01-complete-release-commands.md](tasks/01-complete-release-commands.md) |
| [x] | 02 Cover multiple bundled packages | A missing notice for a second bundled package fails a test | [tasks/02-cover-multiple-bundled-packages.md](tasks/02-cover-multiple-bundled-packages.md) |
| [x] | 03 Split npm package support | Package resolution and validation have their own module | [tasks/03-split-npm-package-support.md](tasks/03-split-npm-package-support.md) |
| [x] | 04 Harden the release tag entry check | The tag check always runs when the script is executed directly | [tasks/04-harden-release-tag-entry-check.md](tasks/04-harden-release-tag-entry-check.md) |

**Finding map:**

| Finding | Outcome |
|---|---|
| F1: PR #61 says `Closes #56` although the Task 06 rollout happens after merge | Unresolved by maintainer decision: keep `Closes #56`. The rollout needs tracking elsewhere after the merge |
| F2 | Task 01 |
| F3 | Task 02 |
| F4 | Task 03 |
| O1 | Task 04 |
| E1: the integration suite has not run on this change, because CI skips draft PRs (run 52765205462) | No code fix. Mark PR #61 ready and require a green `integration` job before merging |
