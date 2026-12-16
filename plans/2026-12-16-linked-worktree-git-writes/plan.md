# Bounded git write access for linked worktrees Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** Let a sandboxed agent in a linked-worktree workspace run local git write operations
(`add`, `commit`, branch create/switch, `stash`, `tag`, `reset`, `rebase`/merge) without write
access to the git common directory's configuration, hooks, or other host-executed state, and
without access to sibling worktree content (issue #3).

**Architecture:** Git discovery in
`src/runtime-security/profile-application/git-directory.ts` keeps ADR 0002's link-back and
structure validation unchanged and only resolves git directories: it returns `GitDirectories` by
role — linked shape (a `commondir` file names a distinct git common directory) with the git
directory, git common directory, and existing shared git history directories (`objects`, `refs`,
`logs`, `reftable`, in that order), or standalone shape (no `commondir` file) with the git
directory alone. Any discovery failure returns `undefined` and never refuses the opening.
`nono.ts` decides launch access: in linked shape `--allow` git directory, `--read` git common
directory, `--allow` each shared git history directory; in standalone shape `--read` git directory;
any directory inside the workspace scope gets no argument. Argument order does not affect
enforcement (grants form a union); it is fixed for deterministic launch vectors. `apply-profile.ts`
passes the discovered directories through and carries the updated contract comment.

**Tech Stack:** TypeScript (ESM, NodeNext, `node:` builtins only); `node --test` unit tests;
Linux Docker integration suite (`pnpm test:integration`) driving a real sandboxed OpenCode turn
through Paseo and nono 0.83.0.

## Global Constraints

Every task's requirements implicitly include this section. Values are copied from the spec
(`plans/2026-12-16-linked-worktree-git-writes/spec.md`):

- Linked shape launch grants, in this fixed order: `--allow GIT_DIRECTORY`,
  `--read GIT_COMMON_DIRECTORY`, `--allow GIT_COMMON_DIRECTORY/objects`,
  `--allow GIT_COMMON_DIRECTORY/refs`, `--allow GIT_COMMON_DIRECTORY/logs`,
  `--allow GIT_COMMON_DIRECTORY/reftable`.
- Each shared git history directory (`objects`, `refs`, `logs`, `reftable` under the git common
  directory) is granted only when it is a real directory: not a symbolic link, and its canonical
  path equals `GIT_COMMON_DIRECTORY/<name>`. Otherwise that single grant is omitted.
- The git common directory's root stays read-only: the shared git configuration (`config`,
  `hooks/`, `info/`), `packed-refs`, other root files, and `worktrees/<other>`. No `deny` rule is
  used, so the grants enforce identically under Seatbelt (macOS) and Landlock (Linux).
- A git directory without a `commondir` file is its own common directory and holds its own
  `config` and `hooks/`; it keeps today's single `--read GIT_DIRECTORY` grant.
- Any directory already inside the scope gets no argument.
- Any malformed or missing input, failed check, or IO error yields no git grants at all and never
  refuses the opening. A single missing or symlinked shared git history directory omits only
  that grant.
- Access is on by default for every qualifying opening; no setting turns it off.
- No fetch, push, remote credentials, branch deletion, `gc`, or `pack-refs` support; no change
  for a repo-root workspace or a git directory without a `commondir` file beyond today's
  behaviour; no nono command policies, dynamic `@git:*` path tokens, or custom profile; no
  host-side git execution.
- Rollout needs no state or migration; already-running agents keep their launch grants until
  reopened; rollback is a plain revert.

## Domain model

| Glossary term (`docs/contexts/runtime-security/CONTEXT.md`) | Implementing modules and types |
|---|---|
| Git directory | `src/runtime-security/profile-application/git-directory.ts`: `GitDirectories.gitDirectory`, `resolveGitDirectories`; validated as `DirectoryPath` (`directory-path.ts`). |
| Git common directory | `git-directory.ts`: `GitDirectories.gitCommonDirectory` (linked shape); rendered read-only by `nono.ts`. |
| Shared git history | `git-directory.ts`: `SHARED_GIT_HISTORY_FOLDER_NAMES` (`objects`, `refs`, `logs`, `reftable`), `GitDirectories.sharedGitHistoryDirectories`, `resolveSharedGitHistoryDirectories`; `directory-path.ts`: `DirectoryRole` literal `"shared git history directory"`; rendered read-write by `nono.ts`. |
| Shared git configuration | Not modelled in code: it is what the read-only git common directory grant protects. Named in `nono.ts` and `apply-profile.ts` contract comments and in the Task 3 docs. |
| Profile application | `apply-profile.ts`: `applyProfile` contract; `nono.ts`: `BuildNonoLaunchCommandInput.gitDirectories`, `buildNonoArguments`, `gitDirectoryArguments`, `grantOutsideScope`. |

New type: `GitDirectories` in `git-directory.ts` — the discovered git directories by glossary role,
with a `shape` discriminant (`"linked"` / `"standalone"`) naming whether a `commondir` file exists.
It carries no launch-access decision; `nono.ts` owns the mapping to `--allow`/`--read`, as it does
for the scope and the OpenCode runtime directory. `DirectoryPath` remains the only validated-path
value object. The glossary terms **Shared git history** and **Shared git configuration** were
settled during plan review (PR #28 feedback) and are committed before implementation; this plan
does not edit the glossary.

## Docs used

- `plans/2026-12-16-linked-worktree-git-writes/spec.md` — approved spec and requirements source
  (issue #3).
- `docs/agents/planner.md` — planner role rules, including the Domain model requirement above.
- `AGENTS.md` — scoped-branch, commit, and verification-baseline conventions.
- `docs/ARCHITECTURE.md` — ownership lines edited by Task 3.
- `CONTEXT-MAP.md`, `docs/contexts/README.md`,
  `docs/contexts/runtime-security/CONTEXT.md` — bounded context and glossary check: Git directory,
  Git common directory, Shared git history, and Shared git configuration defined.
- `docs/adr/index.md` and `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` — current
  read-only decision rewritten in place by Task 3.
- `docs/features/index.md`, `docs/features/profile-application.md` — capability map edited by
  Task 3.
- `docs/LOGGING.md` — read; this feature adds no logging (discovery stays silent on failure, as
  today).
- `docs/TESTING.md` — gate order, test placement, and naming rules followed by every task.
- `docs/CODING_GUIDELINES.md` — file organisation, domain-language naming, and `DirectoryPath`
  value-object rules followed by Tasks 1–2.
- `README.md` — launch-prefix, effective-access, and limitations sections edited by Task 3.
- `package.json`, `tsconfig.json` — script names and the `src/**` + `test/**` typecheck scope.
- `src/runtime-security/profile-application/git-directory.ts`, `nono.ts`, `apply-profile.ts`,
  `directory-path.ts` — implementation targets read in full during planning.
- `test/runtime-security/profile-application/git-directory.test.ts`, `nono.test.ts`,
  `apply-profile.test.ts` — unit-test targets read in full during planning.
- `test/integration/scenarios/linked-worktree-git.ts`, `scenarios/denied-paths.ts`,
  `support/fixture-worktree.ts`, `support/sandboxed-turn.ts`, `support/commands.ts`,
  `support/agents.ts`, `support/environment.ts`, `fixtures/setup.mjs`, `Dockerfile` — integration
  patterns and the pinned-image git version (see Planning decisions).

UI design: the spec's `## UI Design` section says `ui-design: not-required`. The spec changes
launch grants only — no user interface, screen, component, or copy — so there is no
`ui-design.md` handoff, preview scenario, or ui-integration evidence to plan, and the marker does
not contradict the spec content.

## Planning decisions (no open questions)

Resolved during planning; the tasks below carry them as exact content:

- **Discovery resolves, `nono.ts` grants (PR #28 review).** `resolveGitDirectories` returns
  `GitDirectories` by role instead of today's read-only list; `resolveGitReadDirectories` is
  removed (its only production caller is `apply-profile.ts`). Scope filtering moves from discovery
  to `nono.ts`, so the rendered order always follows the spec's fixed order, including when the git
  directory alone is inside the scope. Task 1 pins this in `nono.test.ts`.
- **Discovery precondition reading.** ADR 0002's validation is unchanged: linked-shape discovery
  still requires `objects/` and `refs/` to exist in the git common directory (checked with
  `stat`, which follows links), and standalone discovery still requires them in the git directory.
  A missing `objects/` therefore still yields no git directories at all, preserving every existing
  discovery-failure test as an `undefined` assertion. A symlinked `objects/` passes that `stat`
  precondition but fails the per-directory `lstat` check, so only its write grant is omitted —
  likewise for `logs/` and `reftable/`, which discovery does not pre-check.
- **Shared-history validation.** Each candidate is checked with `lstat` (must be a directory, not
  a symbolic link), then `realpath` must equal the textual `join(common, name)` path (the common
  directory is already canonical), then `resolveDirectoryPath` constructs the `DirectoryPath`
  with the new `"shared git history directory"` role. Any failure omits only that directory.
  `DirectoryRole` is used only as a diagnostic label (`directory-path.ts`), so adding the literal
  is safe.
- **Task split is three tasks.** Task 1 (discovery + rendering + `applyProfile` wiring + unit
  tests) is one reviewable slice because renaming the discovery export breaks compilation until
  its callers move. Task 2 proves the behavior in a real sandboxed turn; a reviewer can reject it
  independently of Task 1's unit contract. Task 3 rewrites ADR 0002 and the three docs that
  describe the grants; wording is reviewable independently of code. ADR 0002 keeps its filename
  and number; only its title, status date, and body change, so existing links keep resolving. The
  depended-on glossary terms are committed before implementation, satisfying
  `docs/agents/planner.md`; the ADR rewrite itself is a Task 3 deliverable, as the spec's
  Documentation changes list it.
- **Reftable integration branch resolved by verification.** `test/integration/Dockerfile` pins
  `ghcr.io/getpaseo/paseo:0.21.1@sha256:240bf…`. During planning,
  `docker run --rm --entrypoint git ghcr.io/getpaseo/paseo:0.21.1 --version` printed
  `git version 2.39.5`, and `git init --ref-format=reftable` exited 129 with
  `error: unknown option`. The pinned image's git therefore does not support reftable, so per the
  spec the sandboxed reftable commit is covered by unit tests only and the integration scenario
  records the gap as a probe diagnostic. Task 2 Step 1 re-runs this probe; if the pin's git ever
  differs, the implementer stops and reports instead of improvising.
- **Sibling assertion scope.** "Sibling worktree content is not readable" means working-tree
  content outside the scope (the suite's `DENIED_SIBLING` fixture, also covered by
  `scenarios/denied-paths.ts`). Sibling git state under the common directory's `worktrees/`
  folder remains readable under the read-only common grant, exactly as today; only writes there
  stay denied.

## Verification baseline

Full gate, in order (`docs/TESTING.md`): `pnpm run typecheck`, `pnpm test`,
`pnpm run format:check`, `pnpm build`, `pnpm test:integration`. Task-local subsets are listed in
the overview; the integration suite runs the built `dist/`, so Task 2 builds first. Branch
deletion and `gc` are documented limitations, not asserted, because their output varies by git
version (spec).

## Task overview

| # | Title | Objective | Primary files touched | Task-local verification | Task file |
|---|---|---|---|---|---|
| 1 | Grant bounded git access in linked worktrees | Discovery returns git directories by role; `nono.ts` renders them as bounded grants; `applyProfile` wires them | `src/runtime-security/profile-application/git-directory.ts`, `nono.ts`, `apply-profile.ts`, `directory-path.ts`; three unit-test files | Focused `node --test` on the three profile-application test files passes; `pnpm run typecheck`; `pnpm test`; `pnpm run format:check` | [tasks/01-grant-bounded-git-access.md](tasks/01-grant-bounded-git-access.md) |
| 2 | Prove bounded git writes in a sandboxed turn | Extend the linked-worktree integration scenario (writes succeed; shared git configuration, `packed-refs`, and sibling content stay denied) and update the launch-grant assertion | `test/integration/scenarios/linked-worktree-git.ts`, `test/integration/support/fixture-worktree.ts`, `test/integration/support/nono-policy.ts`, `test/integration/profile-application.test.ts` | `pnpm run typecheck`; `pnpm run format:check`; `pnpm build`; `pnpm test:integration` passes | [tasks/02-prove-bounded-git-access.md](tasks/02-prove-bounded-git-access.md) |
| 3 | Document bounded git access for linked worktrees | Rewrite ADR 0002 in place; update index, README, architecture ownership, and feature map | `docs/adr/0002-read-only-git-access-for-linked-worktrees.md`, `docs/adr/index.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/features/profile-application.md` | Grep checks: old read-only wording gone, new bounded wording present; edited links resolve; scope limited to the five files | [tasks/03-document-bounded-git-access.md](tasks/03-document-bounded-git-access.md) |

Task 2 depends on Task 1 (it exercises the built plugin end to end). Task 3 depends on Tasks 1–2
(it documents behavior they implement and prove).

## Rollout notes (not tasks)

- No state or migration. Existing linked-worktree openings gain the write grants on their next
  opening; already-running agents keep their launch grants until reopened. Rollback is a plain
  revert of the three task commits.
- If the integration image's git is ever upgraded to a reftable-capable version, the Task 2 probe
  diagnostic will report support while coverage remains unit-only; revisit the scenario then
  rather than weakening the unit assertions.
- The integration suite builds a disposable image and pulls pinned images/binaries; a transient
  network failure is re-run manually, never treated as a skip (`docs/TESTING.md`).
