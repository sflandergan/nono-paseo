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
