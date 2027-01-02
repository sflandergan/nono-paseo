# Require a Manual Pull of the Official OpenCode Pack: Review-Fix Round 02

**Review context:** PR #76, `04a52ac` (base, `origin/main`) to `a52c062` (head), without local
changes. The PR had six unresolved inline threads and no conversation comments.

## Approved findings

- **F1 (low):** the nono-paseo entry under "Ownership" in `docs/ARCHITECTURE.md:17-25` is one
  nine-line sentence, so single duties are hard to find.
- **F2 (low):** "profile preparation with the official OpenCode pack check" in
  `docs/ARCHITECTURE.md:29-30` is hard to understand.
- **F3 (low):** `docs/features/index.md:5-6` repeats the missing-pack refusal from the feature map,
  which itself states it four times.
- **F4 (low):** `src/runtime-security/profile-application/prepared-profile.ts` puts the nono
  executable and the profile into one object only to carry two values past the opening of Docker
  access. `applyProfile` also keeps a fallback that prepares the profile itself, which only tests
  use.
- **F5 (low):** four test files each define the same missing-pack message.
- **F6 (operator decision):** the README does not say that the user can pull a specific version of
  the official OpenCode pack.

## Fix strategy

Task 01 removes the wrapper object and the fallback without changing behavior. Task 02 shares the
test message; it edits `plugin-entrypoint.test.ts` after Task 01. Tasks 03 to 05 change only
documentation and are independent.

**Verification baseline:** `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`,
`pnpm build`, `pnpm test:integration`. The integration suite has no recorded run for this PR: Docker
was unavailable to the implementer, and CI skips draft PRs. Run it before the merge, and report it
as unavailable with the command and exit code if it cannot run.

## Tasks

| Checkbox | Task | Objective | Link |
|---|---|---|---|
| ☑ | 01 Pass the nono executable and profile directly | The entrypoint prepares both values and `applyProfile` requires them | [tasks/01-pass-executable-and-profile-directly.md](tasks/01-pass-executable-and-profile-directly.md) |
| ☑ | 02 Share the missing-pack message between tests | The expected message is defined once for all tests | [tasks/02-share-missing-pack-message.md](tasks/02-share-missing-pack-message.md) |
| ☑ | 03 Make the architecture doc easier to read | Ownership uses sub-bullets and the opening order is plain | [tasks/03-clarify-architecture-doc.md](tasks/03-clarify-architecture-doc.md) |
| ☑ | 04 State the missing-pack refusal once in the feature docs | The index and feature map no longer repeat it | [tasks/04-state-refusal-once-in-feature-docs.md](tasks/04-state-refusal-once-in-feature-docs.md) |
| ☑ | 05 Document pulling a specific pack version | The README explains the versioned pull | [tasks/05-document-specific-pack-version.md](tasks/05-document-specific-pack-version.md) |

## Finding mapping

| Finding | PR thread | Resolution |
|---|---|---|
| F1 | 5122656076 | Task 03 |
| F2 | 5123046588 | Task 03 |
| F3 | 5123054186 | Task 04 |
| F4 | 5123077634 | Task 01 |
| F5 | 5123371483 | Task 02 |
| F6 | 5123272209 | Task 05 |
| Overlapping fake nono scripts in tests | None | Not in this round: the scripts behave differently |
| Checking the pack version in the plugin | 5123272209 | Not in this round: the spec excludes version checks |
