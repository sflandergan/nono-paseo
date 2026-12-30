# CI

GitHub Actions runs the repository's verification gate on every pull request and every push to
`main`, so a red gate is visible on the pull request. The gating tests are defined in
[TESTING](TESTING.md).

## Workflow

The workflow is [.github/workflows/ci.yml](../.github/workflows/ci.yml).

- `integration` rebuilds `dist/` instead of downloading it from `check`: the integration suite
  rejects a `dist/` whose entrypoint is older than `src/`, and downloaded artifact timestamps make
  that comparison fragile.
- The integration suite mounts the runner's Docker socket into its disposable container and needs
  outbound network to build its image and pull the Paseo and nono images and the OpenCode binary.
  It needs no repository secrets.

### Action pinning

Actions are pinned to full commit SHAs with the version tag in a trailing comment. To update an
action, resolve its new tag to the commit SHA — peeling annotated tags to the commit they point
at — and update the SHA and comment in every job that uses it. These rules cover the actions in
the release workflow.

### Branch protection

Making the jobs required status checks is a manual repository setting, not part of the workflow:
a maintainer may mark `check` and `integration` as required status checks in the repository
settings.

## Release workflow

The release workflow is [.github/workflows/release.yml](../.github/workflows/release.yml). It runs
when a `v*` tag is pushed:

- `tag-check` fails unless the tag is `v` followed by the version in the root `package.json` and
  the tagged commit is on `main`.
- `gate` calls [ci.yml](../.github/workflows/ci.yml) through `workflow_call` with
  `upload-package: true`. The `integration` job packs `dist/`, runs the integration suite against
  the unpacked tarball, and uploads that tarball as the `npm-package` artifact only when the
  `upload-package` input is true.
- `staging` downloads the tarball, writes its integrity to the job summary, and stages it. Only
  this job has `id-token: write`; it has no checkout, no dependency installs, and no npm token.
