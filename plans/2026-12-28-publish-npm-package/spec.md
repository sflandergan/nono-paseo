# Publish the plugin on npm and list it in the Paseo plugin registry

Issue: [#56](https://github.com/sflandergan/nono-paseo/issues/56).
Prerequisite for the first release: [#58](https://github.com/sflandergan/nono-paseo/issues/58), the
move to a public repository.

## Goal

Paseo users install a reviewed version of the plugin with one command, without a local build, and
get fixes through `paseo plugin update`. The first release is `0.1.0`.

## Non-goals

- Moving to a public repository (#58).
- Changing the plugin's runtime behavior. The automatic pull of the official pack stays (ADR 0001).
- macOS CI. A follow-up issue covers a job without Docker; until then macOS is checked by hand.
- Automated version bumps, changelogs, or GitHub releases.
- Publishing through Git or to other package registries.

## Terms

"Package" means the npm package `@sflandergan/nono-paseo`. "Pack" means nono's
`nolabs-ai/opencode`. The glossary does not change.

## Architecture

### npm package

The package is the built `dist/` directory, because Paseo and its registry read the manifest,
entrypoint, and overview from the package root. `pnpm build` writes exactly these files:

| File | Origin |
|---|---|
| `index.server.ts` | bundled from `src/`, as today |
| `paseo-plugin.json` | copied, as today |
| `package.json` | generated, see below |
| `OVERVIEW.md` | copied from the repository root |
| `README.md`, `LICENSE` | copied from the repository root |
| `THIRD-PARTY-NOTICES` | generated: name, version, and license text of every npm package that esbuild's metafile lists as bundled |

The notices are needed because the bundled entrypoint contains `lossless-json`, whose MIT license
requires its copyright and license text in every copy. The build fails when a bundled npm package
has no license file, so a new dependency cannot ship without its notice.

The root `package.json` is the only place where the version is set. It changes as follows:

- `name` becomes `@sflandergan/nono-paseo` and `version` becomes `0.1.0`.
- `description`, `license` (`Apache-2.0`), and `repository`
  (`git+https://github.com/sflandergan/nono-paseo.git`) are added.
- `private: true` stays, so the repository root cannot be published by accident.

The generated `package.json` contains the root's `name`, `version`, `description`, `license`,
`repository`, and `type`, plus `publishConfig.access: "public"`. It has no `private` field, scripts,
dependencies, or development dependencies. Without runtime dependencies the package needs no lock.

The plugin id stays `nono-paseo`. The manifest's `description` is updated to cover filtered
Docker access and Playwright support on macOS. It is identical to the one in `package.json`, because
the registry uses the npm description.

### Release workflow

`.github/workflows/release.yml` runs when a `v*` tag is pushed:

1. **Tag check:** fails unless the tag is `v` followed by the version in `package.json`, and the
   tagged commit is on `main`.
2. **Verification gate:** calls `ci.yml` through `workflow_call`. The `integration` job packs
   `dist/`, runs the integration suite against the unpacked tarball, and uploads that same tarball
   as a workflow artifact.
3. **Staging:** a separate job downloads the tarball, writes its SHA-512 integrity to the job
   summary, and runs `npm stage publish` on it.

Only the staging job has `id-token: write`. It neither checks out the repository nor installs
dependencies, so no repository or dependency code runs with publishing rights. It requires npm
11.15.0 or newer. There is no npm token: npm trusts `release.yml` in this repository, and only for
staging.

npm adds provenance automatically, because the repository and package are public.

### Approval

The maintainer approves the staged version on npm with 2FA. Approval publishes it as `latest`, which
is what `paseo plugin update` offers. [ADR 0012](../../docs/adr/0012-staged-npm-releases.md) records
the decision.

## Release flow

1. A pull request sets the new version. It updates `OVERVIEW.md` and the README if access,
   prerequisites, or limitations changed.
2. After the merge, the maintainer pushes the tag `v<version>` on `main`.
3. The release workflow verifies and stages the package.
4. On a Mac, the maintainer downloads the staged tarball with `npm stage download <stage-id>
   --json`, compares the printed integrity with the job summary, installs the unpacked directory in
   a separate Paseo home, and completes one sandboxed OpenCode turn.
5. The maintainer approves the version, then creates the GitHub release from the tag.

Before `1.0`, every release increments the minor version, including fixes, as the [SemVer
FAQ](https://semver.org/#how-should-i-deal-with-revisions-in-the-0yz-initial-development-phase)
recommends. The GitHub release notes name breaking changes, a higher minimum Paseo version, and
wider sandbox access.

## Error handling

- **Tag check or gate fails:** nothing is staged. Fix it on `main` and release a new version; tags
  are not moved.
- **Staging fails:** rerun the job; it uses the same tarball.
- **macOS check fails:** reject the staged version, fix the problem, and release a new version.
- **A published version is broken:** publish a fixed minor version, and deprecate the broken one on
  npm. Published versions are never replaced.
- **The registry reviewer objects to the automatic pack pull:** the npm package stays available.
  Requiring users to run `nono pull` themselves becomes a follow-up issue that revisits ADR 0001.

## Listing and documentation

- **`OVERVIEW.md`** is the registry's listing page. It has no install commands, badges, contributor
  section, or license section. It covers:
  - the purpose, and that only Paseo's built-in OpenCode provider is supported;
  - the prerequisites: nono, OpenCode, and optionally Docker;
  - the automatic `nono pull nolabs-ai/opencode` on the first launch without the pack: what it
    downloads, that it can run pack hooks and change the user's OpenCode configuration, and that
    running the command beforehand avoids the automatic pull;
  - the profile an agent runs under: the official OpenCode profile, or on macOS the OpenCode
    Playwright profile, with its accepted risk;
  - what an agent can read and write, including shared git history and shared git configuration in
    linked worktrees, the shared `/tmp`, its Docker directories, and host Docker images;
  - limitations: the Linux raw Docker socket gap (#21), readable credentials (#6, #33), and that
    Paseo's own host tools run outside the sandbox.

  It must not suggest stronger isolation than the plugin provides.
- **`README.md`** leads with `paseo plugin install npm:@sflandergan/nono-paseo`, states that this
  needs `npm` on the daemon's `PATH`, and explains updates. The source build moves to a contributor
  section. It explains switching from a directory install: remove that plugin first, because both
  use the same plugin id. Relative links must also work on the npm package page.
- **`docs/RELEASING.md`** is new: the release flow, versioning, first-time npm setup, and what to do
  when a step fails. `AGENTS.md` links to it.
- **`docs/CI.md`, `docs/TESTING.md`, and `docs/ARCHITECTURE.md`** are updated for the release
  workflow, the tested tarball, and the contents of `dist/`.

## Testing

- **Unit tests** cover:
  - the generated `package.json`: expected fields, and no scripts or dependencies;
  - matching descriptions in the manifest and `package.json`;
  - a notice for every bundled package, and a failure when a license file is missing;
  - the tag check: matching, mismatching, and malformed tags.
- **Integration suite:** installs the unpacked tarball instead of files from `dist/`. It keeps
  rejecting unexpected files and an entrypoint older than `src/`, with the new file list. It keeps
  working locally with `pnpm build` followed by `pnpm test:integration`.
- **By hand, for `0.1.0`:** installing through `npm:`, which no automated test covers.

## Rollout

1. Merge the implementation. It publishes nothing by itself.
2. Complete #58. Trusted publishing is tied to a specific repository, so it cannot be set up
   earlier.
3. Set up npm:
   - The account `sflandergan` already exists. Approving a version needs 2FA on it.
   - Stage a version once by hand. npm then creates the package with a public `0.0.0-stage`
     placeholder; trusted publishing needs an existing package. Reject the staged version.
   - Configure trusted publishing for `release.yml`, allowing only staging, and disallow tokens for
     publishing. npm drops the configuration unless it is used successfully within two days.
4. Release `0.1.0` through the release flow.
5. Install it with `paseo plugin install npm:@sflandergan/nono-paseo`, check that `paseo plugin ls`
   reports `running`, and complete a sandboxed OpenCode turn.
6. Submit the package to the Paseo plugin registry.
7. Create the follow-up issue for the macOS CI job.

Existing directory installs keep working and are not migrated automatically.

## UI Design

ui-design: not-required

## To confirm

This does not change the design, but has not been tried:

- **At the first release:** approving `0.1.0` moves `latest` away from the `0.0.0-stage`
  placeholder. If it does not, set the tag by hand.
