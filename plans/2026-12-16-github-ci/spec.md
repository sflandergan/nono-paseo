# GitHub CI

Issue: [#13 Add github ci](https://github.com/sflandergan/nono-paseo/issues/13). The issue has no
body; this spec is the requirements source.

## Goal

Run the repository's verification gate (`docs/TESTING.md`) on GitHub Actions for every pull
request and every push to `main`, so a red gate is visible on the PR instead of depending on a
local run.

The CI gate is the same ordered gate documented in `docs/TESTING.md`: `typecheck`, `test`,
`format:check`, `build`, `test:integration`.

## Non-goals

- Release, publish, or artifact-upload automation.
- Making the jobs required status checks. That is a repository setting, noted as a manual
  follow-up.
- Path filters, matrix builds, or multiple Node versions.
- Retrying failed steps or skipping the integration job when it cannot run.
- Adding an `engines` field or `.node-version` file.
- Changes to `src/`, `test/`, or the integration suite.
- Changes to the gate itself or to `docs/TESTING.md`.

## Architecture

One new file, `.github/workflows/ci.yml`, with two jobs. Both run on `ubuntu-24.04`.

### `check`

Timeout 10 minutes. Steps, in order:

1. Checkout.
2. pnpm setup (`pnpm/action-setup`, which reads `packageManager`, currently `pnpm@12.26.0`).
3. Node setup (`actions/setup-node`) with `node-version: 26` and `cache: pnpm`.
4. `pnpm install --frozen-lockfile`. The repository's `pnpm-workspace.yaml` already enables the
   esbuild install script the build needs.
5. `pnpm run typecheck`
6. `pnpm test`
7. `pnpm run format:check`
8. `pnpm build`

### `integration`

`needs: check`. Timeout 30 minutes, above the suite's own 20-minute test timeout. Steps: checkout,
pnpm setup, Node setup, `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test:integration`.

- It rebuilds `dist/` rather than downloading an artifact from `check`. The suite rejects a
  `dist/` older than `src/`, and artifact download mtimes make that comparison fragile.
- It uses the runner's own Docker daemon. The suite mounts `/var/run/docker.sock` into the
  disposable container and requires the socket to be group-writable; GitHub-hosted runners provide
  it as `root:docker` mode 660.
- The suite builds its own image and pulls the Paseo and nono images and the OpenCode binary, so
  it needs outbound network and no repository secrets.

### Triggers, concurrency, permissions

- Triggers: `pull_request`, `push` to `main`, and `workflow_dispatch`.
- Concurrency group per workflow and ref. `cancel-in-progress` is true only for `pull_request`
  events, so runs on `main` always finish.
- Workflow permissions: `contents: read`.

### Action references

All third-party actions are pinned to full commit SHAs with the version tag in a trailing comment,
matching how the repository pins image digests. Resolve each tag to its commit SHA at
implementation time (peel annotated tags). Tags in use at the time of writing: `actions/checkout`
v7.0.1, `pnpm/action-setup` v6.1.1, `actions/setup-node` v7.2.0.

## Data flow

`pull_request` or `push` to `main` starts the workflow. `check` runs the fast gate; on success
`integration` rebuilds and runs the Docker suite. Either job failing fails the run. Nothing is
persisted between jobs and no artifacts are uploaded.

## Error handling

- A gate step that fails fails its job with that step's output; nothing is retried or swallowed.
- An unavailable runner capability (for example Docker or kernel enforcement) fails the
  `integration` job with the suite's own error. It is never skipped or substituted, per
  `docs/TESTING.md`.
- Superseded PR runs are cancelled by concurrency; that is the only intended early termination.

## Documentation

CI knowledge lives in a dedicated, on-demand document rather than in always-loaded or widely
loaded agent docs.

- **New `docs/CI.md`**, a short map that does not duplicate the gate:
  - the workflow file and its two jobs, and that they mirror the gate in `docs/TESTING.md`;
  - triggers, concurrency, and the SHA-pinning rule for actions;
  - the Landlock caveat and the rule that an unavailable or failed integration job is a failure,
    never a skip;
  - the manual branch-protection follow-up.
- **Area Docs references.** Replace the `<!-- Add project-specific area docs here. -->` placeholder
  in each of these role docs with one entry: `` `docs/CI.md` when the work touches `.github/`
  workflows or CI behavior ``.
  - `docs/agents/brainstorm.md`
  - `docs/agents/planner.md`
  - `docs/agents/review-plan.md`
  - `docs/agents/review-code.md`

Unchanged, on purpose:

- `AGENTS.md` is loaded every session.
- `docs/TESTING.md` is loaded by the planner, review-plan, review-code, and finish agents; they need
  the gate, not the fact that GitHub also runs it. It and `package.json` stay the single source of
  the gate.
- `implement.md`, `finish.md`, `bugfix.md`, and `idea.md` have no Area Docs section; implementers
  receive `docs/CI.md` through plans that name it.
- The README, ADRs, glossary, and feature index: CI is workflow plumbing and adds no domain term or
  hard-to-reverse decision.

## UI Design

ui-design: not-required

## Testing expectations

There are no unit tests for a workflow file. Verification is:

- `actionlint` on `.github/workflows/ci.yml` passes.
- Prettier-checked paths are unaffected (`format:check` covers only `src/` and `test/`).
- The PR's own CI run: both jobs must complete green. This is also the first real check of the
  Landlock assumption below.

## Rollout and migration notes

- **Landlock assumption (risk).** nono enforces the sandbox with the Linux kernel's Landlock. The
  integration suite has so far run only on Docker Desktop's Linux VM. Whether GitHub-hosted
  `ubuntu-24.04` runners support Landlock inside a container with all capabilities dropped is
  unverified. If the first CI run fails on enforcement, report it with the failing step's output
  and decide on a different runner; do not skip or weaken the job.
- **Network flakiness.** The integration job depends on image and binary downloads. No retries are
  added; a transient failure is re-run manually.
- **Branch protection.** After the first green run, a maintainer may mark `check` and
  `integration` as required status checks in repository settings.
- **Branch naming.** The working branch `fancy-dragonfly` does not follow the
  `feature/`/`fix/`/`chore/` convention in `AGENTS.md`; `chore/github-ci` would fit if the branch
  is renamed before publishing.

## Open questions

None blocking. The Landlock outcome is learned from the first CI run.
