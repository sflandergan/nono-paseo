# Automated dependency upgrades

Issue: [#72](https://github.com/sflandergan/nono-paseo/issues/72)

## Goal

Every pinned dependency of this repository is tracked by self-hosted Renovate, which opens upgrade
pull requests daily. Patch and minor updates merge unattended only when pull-request CI exercises
them and their release age of at least 3 days can be trusted. Everything else waits for the
maintainer.

## Non-goals

- Bumping any dependency in the setup change itself.
- Changing plugin runtime behavior, sandbox profiles, the Docker daemon proxy, or credential
  handling.
- Changing the release workflow. Publishing still needs a tag and the maintainer's npm 2FA approval.
- Testing on macOS. The manual check in `docs/RELEASING.md` still covers it.

## Bot choice

| Criterion | Dependabot | Renovate, hosted app | Renovate, self-hosted |
|---|---|---|---|
| npm, Actions, Dockerfile images | Yes | Yes | Yes |
| BuildKit digest in TypeScript | No mechanism found in its docs | Custom manager | Custom manager |
| Third-party write access | None | Mend: code and workflows | None |
| Stored secret | None | None | GitHub App private key |
| Upkeep | Lowest | Low | Own workflow and Renovate updates |

Self-hosted Renovate is chosen: it covers every pin without giving a third party write access.
It uses a GitHub App because CI on pull requests opened with the built-in `GITHUB_TOKEN` waits for
manual approval, which rules out unattended merging.

## Architecture

### Renovate workflow

`.github/workflows/renovate.yml`:

- runs daily and on `workflow_dispatch`, only from `main`, with `permissions: contents: read`;
- exchanges the App's private key for a short-lived token limited to this repository;
- runs `renovatebot/github-action`, pinned by commit SHA with a version comment, with the Renovate
  image pinned by version and digest;
- does not mount the Docker socket and allows no custom post-upgrade commands.

The private key is a secret of a GitHub environment whose deployment branches are limited to `main`.

### GitHub App

A private App owned by the maintainer and installed only on this repository.

- **Write:** contents, pull requests, workflows, issues, commit statuses.
- **Read:** metadata, checks, Dependabot alerts.
- It is on no ruleset bypass list.

### Repository settings

The maintainer applies these by hand:

1. The existing `Protect main` ruleset requires the `check` and `integration` status checks, accepted
   only from GitHub Actions. It has no bypass. Branches need not be up to date before merging.
2. A second ruleset on `main` requires code-owner review. `.github/CODEOWNERS` assigns only
   `.github/` to the maintainer. Repository admins may bypass this ruleset, because GitHub does not
   let authors approve their own pull requests.
3. Dependabot alerts are on. Dependabot's own update pull requests stay off.
4. Auto-merge is allowed, only as part of rollout step 4.

### Renovate configuration

The configuration is a file under `.github/`, so changes to it need code-owner review.

| Pull request | Contents | Merge |
|---|---|---|
| Routine | npm packages other than Paseo, `packageManager`, BuildKit image, `docker` CLI image, gh | Auto |
| OpenCode | OpenCode version and checksums | Auto |
| Lockfile refresh | Indirect npm dependencies, weekly | Auto |
| Paseo | `@getpaseo/client`, `@getpaseo/plugin`, and the Paseo test image | Maintainer |
| nono | nono test image and nono pack | Maintainer |
| Actions and Renovate | Every GitHub Action and the Renovate image | Maintainer |
| Majors | One pull request per dependency, including `NODE_VERSION`; Paseo majors stay in the Paseo group | Maintainer |

- All groups except the lockfile refresh are checked daily. Each has at most one open pull request,
  which newer versions update in place.
- A minor update of a `0.x` dependency counts as minor.
- OpenCode is separate because it moves fast and is the likeliest to fail the suite; a failure must
  not block the routine updates. Its `cli-rs-*` releases are ignored.
- Branches use the prefix `chore/renovate-`. Merges are squashed. The dependency dashboard issue is
  on.
- Commit messages carry no `Co-Authored-By` lines.

### Merge rule

An update auto-merges only when all of these hold:

1. It is a patch or minor update, or the lockfile refresh.
2. Pull-request CI exercises it.
3. It is at least 3 days old by a release date that can be trusted.
4. `check` and `integration` pass.

Security fixes follow the same rule with no exception. Dependabot alerts report a vulnerability
immediately, and the maintainer can update by hand when a fix cannot wait.

Release dates are not trusted in these cases, so those updates wait for the maintainer:

- **GHCR images** (Paseo, nono, Renovate) have no release date in the registry.
- **Actions and the nono pack** are dated by the tag's commit, which a moved tag can backdate.

An auto-merge candidate without a release date is held, never merged.

### Indirect dependencies

Renovate's release age covers only listed packages. `pnpm-workspace.yaml` therefore sets pnpm's
minimum release age to 3 days, which also applies to local installs.

`@getpaseo/*` is exempt from both settings. The Paseo image has no release date, so aging only the
npm packages would regularly put mismatched versions in one pull request. The maintainer checks the
release dates when reviewing the Paseo pull request.

### Custom managers

Each custom manager matches the version and digest together and updates both.

| Pin | File | Change to the file |
|---|---|---|
| BuildKit image | `docker-builder-image.ts` | A comment beside the digest names `v0.35.2-rootless`, which has the pinned digest. Updates keep the `-rootless` suffix and skip release candidates. |
| gh, OpenCode | `test/integration/Dockerfile` | The version moves next to each architecture's checksum, so each pair is updated as a unit. Uses the `github-release-attachments` datasource. |
| nono pack | `test/integration/Dockerfile` | None. Versions come from the `opencode-v*` tags of `nolabs-ai/nono-packs`. |
| `NODE_VERSION` | `ci.yml`, `release.yml` | None. Both files change together. |
| Renovate image | `renovate.yml` | New file. |

`docker:29-cli` floats within its major version today, so new builds pick up releases of any age. The
setup change pins it to the full version and digest the tag then points at, provided that version is
at least 3 days old. Renovate's built-in Dockerfile support updates it from there.

The Dockerfile comment that names nono 0.83.0 drops the version, so that it does not go stale.
SHA pins with version comments and digest pins are kept everywhere.

## Data flow

1. The daily run reads the pins from `main` and looks up newer versions.
2. Versions that are too young, or auto-merge candidates without a date, are held and listed on the
   dashboard.
3. Renovate opens or updates one pull request per group, including `pnpm-lock.yaml`.
4. The App's pull request triggers CI as usual.
5. For auto-merge groups, GitHub merges once the required checks pass. Other groups wait for the
   maintainer.
6. In the Paseo pull request the maintainer decides whether to raise `requirements.paseo` in
   `paseo-plugin.json`. Renovate never edits it, because the suite tests only the new version.

## Failure handling

- **A check is red or missing:** GitHub refuses the merge.
- **A checksum is wrong or not updated:** the Dockerfile's `sha256sum -c` fails the integration job.
- **Paseo versions differ:** a unit test fails.
- **Renovate fails or the key is revoked:** the workflow run is red and no updates arrive. Nothing
  merges because of it.
- **Two green pull requests clash on `main`:** CI on `main` turns red, and the release gate reruns
  the full suite before anything is staged.

### Accepted risk

CI guards against broken updates, not against a compromised Renovate. A compromised Renovate or a
leaked App key could weaken CI through files Renovate must be able to change, such as the `test`
script in `package.json`, and then merge. Code-owner review keeps the workflows and Renovate's rules
out of reach. The maintainer's review of Renovate's own updates and the npm 2FA approval are the
remaining defences.

## Testing

Unit tests in `test/packaging/` check that:

- each custom manager's pattern matches its intended pins the exact expected number of times, so a
  refactor cannot silently drop coverage;
- both architectures of gh, and both of OpenCode, name the same version;
- `@getpaseo/client`, `@getpaseo/plugin`, and the Paseo image name the same version; and
- `NODE_VERSION` is the same in every workflow that sets it.

The existing gate must pass: typecheck, unit tests, format check, build, and integration suite.

The trial in rollout step 3 must show that:

- a dry run lists every pin in this spec;
- npm packages and the Paseo image land in one pull request;
- BuildKit, gh, and OpenCode updates change version and digest together;
- `pnpm install --frozen-lockfile` passes on Renovate's branches, and `allowBuilds` still works;
- an update younger than 3 days is held, including a security fix;
- an auto-merge candidate without a release date is held; and
- GitHub refuses to merge a pull request with a failing required check, and one that changes
  `.github/` without code-owner review.

If a pin cannot be tracked as described, auto-merge stays off until this spec is amended.

## Rollout

1. The maintainer creates the App and the environment, and applies repository settings 1 and 3.
2. The setup pull request merges with auto-merge off in Renovate's configuration. The maintainer then
   applies repository setting 2, which needs the `CODEOWNERS` file. The GitHub setting alone is not
   enough to keep auto-merge off, because Renovate can also merge pull requests itself.
3. The maintainer runs the trial. The first upgrade pull requests are merged by hand.
4. After the trial passes, a second pull request turns auto-merge on for the three auto-merge groups,
   and the maintainer allows auto-merge in the repository settings.

To roll back, disable the Renovate workflow and uninstall the App.

## Documentation

- `docs/CI.md`: what is tracked and who merges it, the App and its key, the repository settings, and
  the updated action-pinning and branch-protection sections.
- A new ADR: self-hosted Renovate, the merge rule, and the accepted risk.

No glossary change is needed; this is repository tooling.

## UI Design

ui-design: not-required

## Open questions

None.
