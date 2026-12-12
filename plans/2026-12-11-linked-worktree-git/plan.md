# Linked-Worktree Git Access Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** A sandboxed OpenCode agent whose workspace is a linked git worktree can run read-only git operations (`rev-parse`, `log`, `diff`, …) even though the git directory and git common directory live outside the workspace directory.

**Architecture:** A new fail-soft resolver module on the trusted host (`git-directory.ts`, mirroring `opencode-runtime-directory.ts`) inspects only `<worktree>/.git` and returns zero, one, or two canonical directories outside the worktree directory — but only when `.git` is a plain file (not a symbolic link), the git directory it names links back to this worktree (its `gitdir` file holds the path back to the `.git` file), and both directories have the structure git creates (`HEAD`; `worktrees/`, `objects/`, `refs/`). `applyProfile` passes those directories into `buildNonoLaunchCommand`, whose pure argument builder adds a `--read` pair for each; scope selection is unchanged and failed discovery grants nothing without refusing the launch. The Docker integration suite proves real sandboxed `git rev-parse HEAD` / `git log` against its existing linked-worktree fixture, and docs (ADR 0002, glossary, README, feature map) record the read-only decision and the linked-worktree write limitation.

**Tech Stack:** TypeScript (NodeNext, `strict`), Node `node:test`, pnpm scripts, nono `nolabs-ai/opencode` profile, Docker/testcontainers integration suite.

## Global Constraints

Copied from the spec; every task implicitly includes this section.

- New module `src/runtime-security/profile-application/git-directory.ts` exports `resolveGitReadDirectories(worktreeDirectory: DirectoryPath): Promise<readonly DirectoryPath[]>`; it reuses `directory-path.ts` helpers by import and `scope.ts` is unchanged.
- Discovery never throws for discovery problems: malformed or missing input, a failed check, or an IO error while inspecting the worktree directory yields `[]` and the launch proceeds exactly as today. `src/` has no logger; no new diagnostic, logging, or user-visible surface is added.
- Output is zero, one, or two canonical directory paths, git directory first, that lie outside the worktree directory. Discovery drops a candidate already within the worktree directory — `--allow <scope>` already covers it — so the launch builder does no containment check.
- `<worktree>/.git` must be a plain file: a symbolic link (dangling or not) grants nothing, so a link in the writable worktree directory cannot borrow another worktree's `.git` file. Every file discovery reads is checked with `lstat` as a regular file.
- Inside `git-directory.ts`, no function takes or returns a file path as `string`: directories are `DirectoryPath`, files and folders are named by the literal unions `GitFileName` and `GitFolderName`.
- Each granted candidate adds a `--read <path>` pair to the launch vector. No `--allow` or `--write` argument is ever added for git paths. The rest of the vector is byte-identical to today; a launch with no discovered git directories produces today's exact vector.
- Git write operations (`add`, `commit`, checkout, stash, …) inside the sandbox for linked worktrees remain denied; this is a documented limitation, not a silent gap.
- The existing exposure of a normal repo-root workspace (its `.git` directory inside `--allow <scope>` read-write) is unchanged. No parent-directory walk (subdirectory workspaces are out of scope) and no `GIT_DIR`/environment-based discovery; only the worktree directory's own `.git` is read.
- No configuration, schema, or migration impact; discovery writes no state (read-only host-side inspection), so rollback is a plain revert.
- Verification baseline (per `docs/TESTING.md`): `pnpm run typecheck`, `pnpm test`, `pnpm build`, `pnpm test:integration` — in that order. TDD for behavior changes; test names state the triggering situation and expected behavior in domain terms, with no code identifiers, internal working terms, technique words, or change history.
- Changed TypeScript function-like bodies over 40 physical lines require decomposition review (`docs/CODING_GUIDELINES.md`); changed exported declarations document their contract. Enumerate both in the changed-code audit at handoff.

## Docs Used

- `plans/2026-12-11-linked-worktree-git/spec.md` (spec; `## UI Design` marker: `ui-design: not-required` — launch-argument change only, no UI-design artifacts)
- `docs/agents/planner.md`
- `docs/ARCHITECTURE.md` — ownership, hook boundary, trust boundary
- `CONTEXT-MAP.md`, `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md` — Workspace directory is the linked worktree itself, "not the original checkout" (lines 16–18); this plan crosses that boundary read-only for the git directory and git common directory only, never the original checkout's working tree
- `docs/adr/index.md`, `docs/adr/0001-automatic-official-pack-bootstrap.md` — ADR format for Task 04's ADR 0002
- `docs/features/index.md`, `docs/features/profile-application.md`
- `docs/LOGGING.md` (title only — `src/` has no logger; diagnostics are launch-refusing errors only)
- `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`
- Code: `src/runtime-security/profile-application/{nono,apply-profile,opencode-runtime-directory,directory-path,scope}.ts`; tests `test/runtime-security/profile-application/{nono,apply-profile,opencode-runtime-directory,directory-path}.test.ts`; integration `test/integration/{profile-application.test.ts,fixtures/setup.mjs,support/nono-policy.ts,support/fixture-worktree.ts,support/sandboxed-turn.ts,scenarios/allowed-worktree.ts,scenarios/paseo-plugin-read-only.ts}`

## Decisions and Assumptions

Verified during planning; no open questions remain.

- **UI design:** `ui-design: not-required` in the spec matches its content (no screen, flow, state, or accessibility change). Standard path; no `ui-design.md` handoff or ui-integration evidence.
- **Grilling skipped (proportional):** the terminology (**git directory**, **git common directory**) and the read-only decision are already settled by the spec's Terminology and Alternatives sections in git's own terms; the glossary check above shows no contradiction (grants cover the git directory and git common directory, never the original checkout's working tree). No new fuzzy language or hard-to-reverse decision is introduced by this plan itself.
- **Typed paths:** `git-directory.ts` keeps pointer text read from a file (untrusted) as the only strings; every directory is a `DirectoryPath` and every file or folder is named by `GitFileName` / `GitFolderName`, so a misspelt name fails to compile. The test fixture holds `DirectoryPath` values and joins file names inline.
- **Optional launch field:** `BuildNonoLaunchCommandInput.gitReadDirectories` is optional (`readonly gitReadDirectories?: readonly DirectoryPath[]`), defaulting to `[]` in `buildNonoArguments`. Existing call sites in `nono.test.ts` keep compiling unchanged, and omission means "no git grants", which is exactly today's vector.
- **Containment filtering lives only in discovery:** it returns only paths outside the worktree directory (its documented contract), and `buildNonoArguments` maps whatever directories it is handed to `--read` pairs with no containment check. This satisfies acceptance criterion 3 at the lowest layer that observes it (`docs/TESTING.md`).
- **File-type inspection:** every file discovery reads (`.git`, `HEAD`, `gitdir`, `commondir`) is checked with `lstat` and must be a regular file, so a symbolic link, fifo, directory, or absent entry grants nothing and a fifo can never block discovery. The `commondir` *presence* check also uses `lstat`, so a dangling `commondir` symlink counts as present-but-unreadable (no grant) rather than silently falling back to the no-`commondir` shape. `objects/`, `refs/`, and `worktrees/` are checked as directories with `stat`.
- **`runNonoProbe` unchanged:** Task 03 updates only the exact-grant assertions in `nono-policy.ts`; the trusted-driver probe helper keeps passing its own explicit trailing grants, per the spec's integration scope.
- **`git status` probe:** not an acceptance criterion. Task 03 records its observed exit code/output as a test diagnostic; Task 04 contains both exact README wordings and the rule for choosing between them from that diagnostic. This resolves the spec's only implementation-time unknown without changing discovery, grants, or acceptance criteria.

## Acceptance Coverage

| Spec criterion | Task(s) |
|---|---|
| 1. Linked worktree whose git directory links back to the workspace: a `--read` for the git directory and one for the git common directory; sandboxed `rev-parse`/`log` succeed in integration | 01, 02, 03 |
| 2. No `commondir` file (common = git directory): exactly one `--read` | 01, 02 |
| 3. Candidate(s) inside the worktree directory: no argument gained | 01 (returns `[]`) |
| 4. Malformed/dangling/missing link back/failed check: today's vector, launch succeeds | 01, 02 |
| 5. `.git` directory, symbolic link, or absent: today's vector | 01 |
| 6. No `--allow`/`--write` git argument ever (asserted in tests) | 01 (allow lists unchanged), 02 (explicit assertions) |
| 7. Hand-written `.git` to another repo (no link back), or `.git` symlink to another worktree's `.git`: no grant | 01 (link-back and symbolic-link tests) |

## Verification Baseline

- Per task: the focused `node --test <file>` commands in each task file, then `pnpm run typecheck` and `pnpm test`.
- Task 03 / final gate: `pnpm run typecheck`, `pnpm test`, `pnpm build`, `pnpm test:integration` (build before integration; the suite runs the built `dist/`). A Docker/integration unavailability is reported with the exact command and exit code, never treated as a skip (`docs/TESTING.md`).
- Task 04 is documentation-only: no application checks (per `AGENTS.md`); verify by reading back each edited region and confirming links resolve.

## Task Overview

| # | Title | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|---|
| 01 | Discover git read directories | Add fail-soft `resolveGitReadDirectories` plus the discovery test matrix | `src/runtime-security/profile-application/git-directory.ts` (create), `directory-path.ts`, `test/runtime-security/profile-application/git-directory.test.ts` (create) | `node --test test/runtime-security/profile-application/git-directory.test.ts`; `pnpm run typecheck`; `pnpm test` | [tasks/01-discover-git-read-directories.md](tasks/01-discover-git-read-directories.md) |
| 02 | Grant git reads in the launch vector | Wire discovery through `applyProfile` into `buildNonoArguments` as read-only `--read` pairs | `src/runtime-security/profile-application/nono.ts`, `apply-profile.ts`; tests `nono.test.ts`, `apply-profile.test.ts` | Focused `nono.test.ts` + `apply-profile.test.ts`; `pnpm run typecheck`; `pnpm test` | [tasks/02-grant-git-reads-in-launch-vector.md](tasks/02-grant-git-reads-in-launch-vector.md) |
| 03 | Prove sandboxed git in the integration suite | Add linked-worktree git scenario, update exact-grant assertions, record `git status` probe | `test/integration/support/fixture-worktree.ts`, `support/nono-policy.ts`, `scenarios/linked-worktree-git.ts` (create), `profile-application.test.ts` | `pnpm run typecheck`; `pnpm test`; `pnpm build`; `pnpm test:integration` | [tasks/03-prove-sandboxed-git-in-integration-suite.md](tasks/03-prove-sandboxed-git-in-integration-suite.md) |
| 04 | Document read-only git access | ADR 0002, glossary entries, README grants + limitation, feature map note | `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` (create), `docs/adr/index.md`, `docs/contexts/runtime-security/CONTEXT.md`, `README.md`, `docs/features/profile-application.md` | Read-back + `ls`/`grep` link and content checks (docs-only, no app checks) | [tasks/04-document-read-only-git-access.md](tasks/04-document-read-only-git-access.md) |

---
