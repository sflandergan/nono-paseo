# Task 2: Document GitHub Actions CI workflow

**Objective:** Create `docs/CI.md` mapping the workflow from Task 1, and point the Area Docs
sections of `docs/agents/brainstorm.md`, `docs/agents/planner.md`, `docs/agents/review-plan.md`,
and `docs/agents/review-code.md` at it.

**Files:**

- Create: `docs/CI.md`
- Modify: `docs/agents/brainstorm.md:19`
- Modify: `docs/agents/planner.md:33`
- Modify: `docs/agents/review-plan.md:27`
- Modify: `docs/agents/review-code.md:23`
- Test/verify: `grep` checks in Steps 1 and 4 (documentation-only; no application checks)

**Dependencies:** Task 1 (`.github/workflows/ci.yml` exists; `docs/CI.md` links to it).

**Interfaces:**

- Consumes: from Task 1, workflow `CI` with job ids `check` (timeout 10) and `integration`
  (timeout 30, `needs: check`); triggers `pull_request`, push to `main`, `workflow_dispatch`;
  concurrency group per workflow and ref with `cancel-in-progress` only for `pull_request`;
  `permissions: contents: read`; actions pinned to full commit SHAs with version-tag comments.
- Produces: `docs/CI.md`, referenced by the new Area Docs line in the four role docs. Implementers
  on later CI-touching work reach `docs/CI.md` through plans that name it.

Unchanged on purpose (do not edit): `AGENTS.md`, `docs/TESTING.md`, `package.json`, the README,
ADRs, the glossary, and `docs/features/index.md`, plus the role docs with no Area Docs section
(`implement.md`, `finish.md`, `bugfix.md`, `idea.md`).

- [ ] **Step 1: Verify the Area Docs references and `docs/CI.md` are absent**

Run:

```bash
grep -rn "docs/CI.md" docs/agents/brainstorm.md docs/agents/planner.md docs/agents/review-plan.md docs/agents/review-code.md
```

Expected: exit code 1, no matches.

Run: `grep -rn "Add project-specific area docs here" docs/agents/`

Expected: exit code 0 with four matches — `docs/agents/brainstorm.md:19`,
`docs/agents/planner.md:33`, `docs/agents/review-plan.md:27`, `docs/agents/review-code.md:23` —
each the line `<!-- Add project-specific area docs here. -->`.

- [ ] **Step 2: Create `docs/CI.md`**

Create `docs/CI.md` with exactly this content:

```markdown
# CI

GitHub Actions runs the repository's verification gate on every pull request and every push to
`main`, so a red gate is visible on the pull request. The gate itself — the ordered package
scripts — is defined once in [TESTING](TESTING.md); this page only maps it to GitHub Actions.

## Workflow

The workflow is [.github/workflows/ci.yml](../.github/workflows/ci.yml). Both jobs run on
`ubuntu-24.04`:

- `check` (timeout 10 minutes) — checkout, pnpm setup, Node 26 setup, then
  `pnpm install --frozen-lockfile`, `pnpm run typecheck`, `pnpm test`,
  `pnpm run format:check`, and `pnpm build`.
- `integration` (timeout 30 minutes) — runs after `check`, repeats the setup, rebuilds `dist/`
  instead of downloading an artifact from `check`, and runs `pnpm test:integration` against the
  runner's Docker daemon. The suite mounts `/var/run/docker.sock` into its disposable container
  and needs outbound network to build its image and pull the Paseo and nono images and the
  OpenCode binary; it needs no repository secrets.

### Triggers, concurrency, and permissions

The workflow triggers on `pull_request`, on push to `main`, and on manual `workflow_dispatch`.
Its concurrency group is per workflow and ref, and `cancel-in-progress` is true only for
`pull_request` events, so runs on `main` always finish. It runs with
`permissions: contents: read`. No artifacts are uploaded and nothing is persisted between jobs.

### Action pinning

All third-party actions are pinned to a full commit SHA with the version tag in a trailing
comment, matching how `test/integration/Dockerfile` pins image digests. To update an action,
resolve its new tag to the commit SHA — peeling annotated tags to the commit they point at — and
update the SHA and comment everywhere the action is used (both jobs).

### Landlock caveat

The integration suite drives a real sandboxed OpenCode turn, so nono enforces the sandbox with
the Linux kernel's Landlock inside the suite's disposable container, which runs with all
capabilities dropped. The suite has run so far only on Docker Desktop's Linux VM; whether
GitHub-hosted `ubuntu-24.04` runners support Landlock that way is unverified until the first
green CI run. If the `integration` job then fails on enforcement, report the failing step's
output and decide on a different runner. An unavailable or failed integration job is a failure,
never a skip, per [TESTING](TESTING.md); do not skip or weaken the job to make CI pass.

### Branch protection

Making the jobs required status checks is a manual repository setting, not part of the workflow.
After the first green run, a maintainer may mark `check` and `integration` as required status
checks in the repository settings.
```

- [ ] **Step 3: Replace the Area Docs placeholder in each of the four role docs**

In each file below, replace the exact line `<!-- Add project-specific area docs here. -->` with
the exact line `` - `docs/CI.md` when the work touches `.github/` workflows or CI behavior ``:

- `docs/agents/brainstorm.md` (line 19)
- `docs/agents/planner.md` (line 33)
- `docs/agents/review-plan.md` (line 27)
- `docs/agents/review-code.md` (line 23)

- [ ] **Step 4: Verify the references, the links, and the scope**

Run: `grep -rn "Add project-specific area docs here" docs/agents/`

Expected: exit code 1, no matches.

Run:

```bash
grep -rn 'docs/CI.md' docs/agents/brainstorm.md docs/agents/planner.md docs/agents/review-plan.md docs/agents/review-code.md
```

Expected: exit code 0 with four matches, one per file, each containing the exact line
`` - `docs/CI.md` when the work touches `.github/` workflows or CI behavior ``.

Run: `test -f docs/CI.md && test -f .github/workflows/ci.yml && test -f docs/TESTING.md`

Expected: exit code 0 (both relative links in `docs/CI.md` resolve).

Run: `git status --short`

Expected: exactly the four modified role docs (`docs/agents/brainstorm.md`,
`docs/agents/planner.md`, `docs/agents/review-plan.md`, `docs/agents/review-code.md`) and the new
untracked `docs/CI.md`; `AGENTS.md`, `docs/TESTING.md`, and `package.json` are unchanged. This is
a documentation-only change and needs no application checks (`docs/TESTING.md`).

- [ ] **Step 5: Commit**

```bash
git add docs/CI.md docs/agents/brainstorm.md docs/agents/planner.md docs/agents/review-plan.md docs/agents/review-code.md
git commit -m "docs: document GitHub Actions CI workflow"
```

Expected: one commit containing only `docs/CI.md` and the four role docs.
