# Spec — Read-only git access for linked worktrees in the sandbox

- Issue: [#15 Cannot access git meta data](https://github.com/sflandergan/nono-paseo/issues/15)
- Status: Ready for implementation
- Area: Profile application (`src/runtime-security/profile-application/`)

## Terminology

Canonical terms in this spec are git's own: **git directory** (per-worktree, e.g.
`<main-repo>/.git/worktrees/<name>`; `git rev-parse --git-dir`) and **git common
directory** (shared, e.g. `<main-repo>/.git`; `git rev-parse --git-common-dir`).
"Git metadata" appears only when quoting issue #15. The literal file-format tokens
`gitdir:` (in a `.git` file) and `commondir` (the file inside a git directory) are
quoted exactly where the format is meant.

## Goal

A sandboxed OpenCode agent whose workspace is a linked git worktree can run
read-only git operations (`rev-parse`, `log`, `diff`, …) even though the git
directory and git common directory live outside the workspace directory.

## Background / root cause

- The launch grants exactly `--workdir <scope>`, `--allow <scope>`,
  `--allow /tmp`, and `--read <opencode-runtime-dir>`
  (`src/runtime-security/profile-application/nono.ts:62-82`). No `.git` handling
  exists in `src/`.
- In a linked worktree the workspace's `.git` is a *file* containing
  `gitdir: <main-repo>/.git/worktrees/<name>`. That git directory's `commondir`
  file points to the shared `<main-repo>/.git`. Both are outside the granted
  scope, so sandboxed git fails (issue #15).
- The Runtime Security glossary defines a linked worktree's workspace directory
  as the worktree itself, "not the original checkout"
  (`docs/contexts/runtime-security/CONTEXT.md:16-18`). This spec crosses that
  boundary deliberately, read-only, for the git directory and git common
  directory only — never the original checkout's working tree.
- The plugin already can append repeatable `--read`/`--allow` arguments via
  `buildNonoArguments`; nothing upstream (nono profile, Paseo hook) blocks an
  added read grant.

## Non-goals

- Git *write* operations (`add`, `commit`, checkout, stash, …) inside the
  sandbox for linked worktrees. They remain denied; this is a documented
  limitation, not a silent gap (see Docs).
- Changing the existing exposure of a normal repo-root workspace, whose `.git`
  directory already sits inside `--allow <scope>` read-write. That parity
  question is out of scope.
- Workspaces that are subdirectories of a repo (`.git` in a parent directory).
  Discovery does not walk up (YAGNI; nothing in the issue requires it).
- `GIT_DIR` / environment-based git location. Discovery reads only the worktree
  directory's own `.git`.
- Any new diagnostic, logging, or user-visible surface for degraded discovery.
  `src/` has no logger; diagnostics are launch-refusing errors only.
- Upstream changes to the official `nolabs-ai/opencode` nono profile.

## Design

### Discovery (trusted host, pre-launch)

New module `src/runtime-security/profile-application/git-directory.ts` exports
`resolveGitReadDirectories(worktreeDirectory: DirectoryPath): Promise<readonly DirectoryPath[]>`,
mirroring `opencode-runtime-directory.ts` (one resolver module per added grant,
reusing `directory-path.ts` helpers by import; `scope.ts` is unchanged). Unlike
the runtime-directory resolver it never throws for discovery problems — its
fail-soft posture is part of its contract. Interface:

- Input: canonical worktree directory (same canonicalisation the scope selection
  already applies).
- Output: zero, one, or two canonical directory paths, git directory first,
  that lie outside the worktree directory.
- Discovery failure is never a launch failure: malformed or missing input, any
  failed check, or an IO error while inspecting the worktree directory yields
  `[]` and the launch proceeds exactly as today.

Algorithm:

1. Inspect `<worktree>/.git` without following symbolic links.
   - Absent, or a directory (already inside `--allow <scope>`): no grants.
   - A regular file: continue. Anything else (symbolic link, whether dangling or
     not, fifo, socket): no grants. The sandboxed agent can write to the
     worktree directory, so a link there could otherwise borrow another
     worktree's `.git` file.
2. Parse the first line. It must begin with the literal `gitdir:`; the remainder
   trimmed must be non-empty. A relative path resolves against `<worktree>`.
   Canonicalise with `realpath`; it must be an existing directory — the git
   directory.
3. The git directory must link back to this worktree (all required):
   - `<gitdir>/HEAD` exists as a regular file.
   - `<gitdir>/gitdir` exists as a regular file whose first line, resolved
     against the git directory if relative and canonicalised, equals
     `<worktree>/.git`. (Git creates this `gitdir` file, holding the path back
     to the `.git` file, for linked worktrees, submodules, and separate-git-dir
     setups. Step 1 guarantees `<worktree>/.git` is not a link, so the
     comparison cannot be satisfied through one.)
4. Git common directory:
   - If `<gitdir>/commondir` exists: parse its first line (relative resolves
     against the git directory), canonicalise; it must be an existing directory
     containing `objects/` and `refs/` subdirectories, and the git directory
     must sit exactly one level under `<git-common-dir>/worktrees/` (the
     linked-worktree shape `git worktree add` creates).
   - If there is no `commondir` file: the git common directory is the git
     directory itself, which must then contain `objects/` and `refs/`
     (submodule / separate-git-dir shape).
5. Any parse, IO, or existence failure, or any failed check, at any step:
   no grants.

### Grants

- Candidates are the unique canonical paths from discovery, in git-directory,
  then git-common-directory order.
- Discovery drops a candidate already within the worktree directory (canonical
  containment, same semantics as the existing scope helpers); `--allow <scope>`
  already covers it, so it gains no extra argument.
- Each candidate discovery returns is added to the nono launch vector as a
  `--read <path>` pair. No `--allow` or `--write` argument is ever added for
  git paths. The rest of the vector is byte-identical to today.

### Data flow

`applyProfile` (`apply-profile.ts`) resolves the scope as today, calls
`resolveOpenCodeRuntimeDirectory()` and `resolveGitReadDirectories(worktreeDirectory)`, and
passes both into `buildNonoLaunchCommand` via a new
`BuildNonoLaunchCommandInput.gitReadDirectories` field (`nono.ts`).
`buildNonoArguments` adds a `--read <path>` pair for each entry; it stays a pure
mapping from directories to argv and gains no filesystem access. Scope
selection (`scope.ts`) is unchanged. The returned `request.wrap` is unchanged
in shape; a launch with no discovered git directories produces today's exact
vector.

### Security considerations

- The `.git` file is repo-controlled input. A hand-written `gitdir:` line must
  not be able to aim a grant at an unrelated directory (e.g. another project's
  `.git`, or a credential store). Step 1's plain-file requirement, step 3's
  mandatory link back, and step 4's structure/relationship checks mean only
  git-created topologies gain grants; doubt always resolves to no grant.
- Grants are read-only: the sandboxed agent cannot modify the main repo's
  shared `config`, `hooks`, `refs`, or `objects`. (A read-write grant would let
  sandboxed code plant hooks or config that later execute on the host —
  rejected, see Alternatives.)
- Residual exposure, accepted: read access to the same repo's full history and
  the shared git config, which can contain credential-bearing remote URLs.
  This is the same exposure class a normal repo-root workspace already grants
  via `--allow <scope>`, here narrowed to the directories that link back to this
  workspace, and read-only.
- All comparisons use canonical (`realpath`) paths, so symlinked worktree or repo
  paths (including macOS `/tmp` → `/private/tmp`) cannot smuggle a duplicate or
  escaped path past containment. Grants are fixed paths handed to nono at
  launch; later edits to the `.git` file by the sandboxed agent cannot widen
  them.

## Alternatives considered

1. **Read-only git directory + git common directory (chosen).** Fixes the
   reported read operations with zero write exposure into the main repo.
2. **Read-write both directories.** Full git parity including commit, but
   sandboxed code could rewrite shared config/hooks/refs in the main checkout.
   Rejected: widest widening of the trust boundary this plugin exists to hold.
3. **Read-write git directory, read-only git common directory.** Status/`add`
   would work (index lives in the git directory) but commit still fails
   (objects/refs live in the git common directory). Rejected: added complexity
   for operations nobody asked for.

## Acceptance criteria

1. Linked worktree whose git directory links back to the workspace: the
   launch vector gains a `--read` for the git directory and one for the git
   common directory; a sandboxed `git rev-parse HEAD` and `git log` succeed in
   the integration suite.
2. Git directory with no `commondir` file (git common directory = git
   directory): exactly one `--read` is gained.
3. Git directory and/or git common directory already inside the worktree
   directory: no argument gained for that directory.
4. `.git` file malformed, dangling, missing its link back, or failing any
   check: launch vector identical to today; launch succeeds.
5. `.git` a directory, a symbolic link (dangling or not), or absent: launch
   vector identical to today.
6. No `--allow`/`--write` git argument is ever produced (asserted in tests).
7. A hand-written `.git` pointing at another repo's `.git` directory (no
   link back to this worktree), or a `.git` symbolic link to another
   worktree's `.git` file: no grant (covered by criteria 4/5/6 tests).

## Testing expectations

- **Unit** (`test/runtime-security/profile-application/`): update the exact
  launch-vector assertions (`nono.test.ts`, `apply-profile.test.ts`) and add
  the discovery matrix in a new `git-directory.test.ts` (temp-directory
  fixtures): linked worktree (+2 reads), no-`commondir` (+1),
  in-worktree candidates (+0), `.git` directory/absent/symbolic link (+0),
  malformed file, missing link back, wrong link-back target, missing
  `HEAD`, `commondir` without `objects/`+`refs/`, gitdir not under
  `worktrees/` (+0 and launch proceeds).
- **Integration** (Docker suite, `docs/TESTING.md`): the fixture already builds
  a real linked worktree (`test/integration/fixtures/setup.mjs`). Add a
  sandboxed turn that runs `git rev-parse HEAD` / `git log` successfully, and
  update `test/integration/support/nono-policy.ts` exact-grant assertions for
  the two added read grants. During implementation, probe `git status` under
  read-only grants (opportunistic index refresh may warn or fail) and record
  the observed behaviour in the README limitation wording; `status` is not an
  acceptance criterion either way.
- **Baseline:** `pnpm run typecheck` and `pnpm test` pass; the integration
  suite passes (per `AGENTS.md` verification baseline).

## Rollout / migration

- No configuration, schema, or migration impact. Repos/containers without a
  usable `.git` file produce byte-identical launch vectors.
- Behaviour change is limited to linked worktrees (and same-shape submodules /
  separate-git-dir setups) whose git directory links back to this workspace.
- Rollback is a plain revert; no state is written by discovery (read-only
  host-side inspection).

## Documentation deliverables (implementation scope)

- ADR under `docs/adr/` recording the read-only decision, the rejected
  read-write alternative, and the resulting asymmetry with normal repo-root
  workspaces (same format as ADR 0001).
- Glossary entries for **git directory** and **git common directory** in
  `docs/contexts/runtime-security/CONTEXT.md` (definitions only; the git
  directory is not the workspace directory).
- README effective-filesystem-access section: the two added read grants and
  the linked-worktree write limitation.
- `docs/features/profile-application.md`: note the git directory resolution.

## Open questions

None blocking. The only implementation-time unknown is `git status` behaviour
under read-only grants, handled as a probe with documentation consequences
above — it does not change discovery, grants, or acceptance criteria.

## UI Design

ui-design: not-required

Launch-argument change only; no screen, flow, hierarchy, interaction, state,
responsive, or accessibility behaviour changes.
