# Task 1: Add GitHub Actions CI workflow

**Objective:** Create `.github/workflows/ci.yml` with `check` and `integration` jobs that mirror
the verification gate in `docs/TESTING.md`, with every action pinned to a full commit SHA.

**Files:**

- Create: `.github/workflows/ci.yml`
- Test/verify: `actionlint` on the created file (no test file exists or is created for a workflow)

**Dependencies:** None. Executes before Task 2, which documents this workflow.

**Interfaces:**

- Consumes: `package.json` scripts `typecheck`, `test`, `format:check`, `build`,
  `test:integration`; `packageManager: pnpm@12.26.0` (read by `pnpm/action-setup`);
  `pnpm-workspace.yaml`, which already enables the esbuild install script the build needs.
- Produces: workflow `CI` in `.github/workflows/ci.yml` with job ids `check` (timeout 10) and
  `integration` (timeout 30, `needs: check`), triggered by `pull_request`, push to `main`, and
  `workflow_dispatch`. Task 2 documents these exact job ids, triggers, and pinning rule, and the
  branch-protection follow-up names the `check` and `integration` jobs.

- [ ] **Step 1: Verify the action pins resolve to the SHAs used below**

Run:

```bash
git ls-remote https://github.com/actions/checkout.git refs/tags/v7.0.1 'refs/tags/v7.0.1^{}'
git ls-remote https://github.com/pnpm/action-setup.git refs/tags/v6.1.1 'refs/tags/v6.1.1^{}'
git ls-remote https://github.com/actions/setup-node.git refs/tags/v7.2.0 'refs/tags/v7.2.0^{}'
```

Expected output, exactly these four lines (the first and fourth tags are lightweight, so they have
no `^{}` line and pin directly; `pnpm/action-setup` v6.1.1 is annotated, so pin the peeled commit
`73e46992e05b19abd31f2f3c20e0e7370d762115`, second line for that repo):

```text
3d3c42e5aac5ba805825da76410c181273ba90b1	refs/tags/v7.0.1
9bbca1e9dc2902adb87e8780fe5c98796985a62d	refs/tags/v6.1.1
73e46992e05b19abd31f2f3c20e0e7370d762115	refs/tags/v6.1.1^{}
8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce	refs/tags/v7.2.0
```

If any line differs, stop and report the actual output instead of editing the SHAs in Step 3: a
tag has moved and the plan's pin is stale.

- [ ] **Step 2: Run `actionlint` to verify it fails before the workflow exists**

Run: `actionlint .github/workflows/ci.yml`

Expected: exit code 3 with stderr
`could not read ".github/workflows/ci.yml": open .github/workflows/ci.yml: no such file or directory`
(verified against the `actionlint` 1.7.12 installed in this environment).

- [ ] **Step 3: Create the workflow file**

Run: `mkdir -p .github/workflows`

Create `.github/workflows/ci.yml` with exactly this content:

```yaml
name: CI

on:
  pull_request:
  push:
    branches:
      - main
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

jobs:
  check:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 26
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm run typecheck
      - run: pnpm test
      - run: pnpm run format:check
      - run: pnpm build

  integration:
    needs: check
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 26
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm build
      - run: pnpm test:integration
```

- [ ] **Step 4: Run `actionlint` to verify the workflow passes, and check the pins**

Run: `actionlint .github/workflows/ci.yml`

Expected: exit code 0, no output. (This exact content was verified against `actionlint` 1.7.12
during planning; the post-push PR run, with both jobs green, is the remaining verification.)

Run: `grep -n "uses:" .github/workflows/ci.yml`

Expected: six lines — the three pinned actions with their version comments, in checkout, pnpm
setup, Node setup order in each job: lines 22–24 in `check`, repeated at lines 39–41 in
`integration`:

```text
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
```

No local `typecheck`/`test`/`format:check`/`build` run belongs to this task: no `src/` or `test/`
files change, and `format:check` covers only `src/**/*.ts` and `test/**/*.ts`.

- [ ] **Step 5: Confirm the change scope**

Run: `git status --short`

Expected: only `?? .github/` (the new `.github/workflows/ci.yml`); no other modified or untracked
files.

- [ ] **Step 6: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: add GitHub Actions verification workflow"
```

Expected: one commit containing only `.github/workflows/ci.yml`.
