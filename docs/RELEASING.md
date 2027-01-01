# Releasing

nono-paseo is published on npm as `@sflandergan/nono-paseo`.

## Release flow

1. A pull request sets the new version in the root `package.json`. It also updates `OVERVIEW.md`
   and the README when access, prerequisites, or limitations changed.
2. After the merge, the maintainer pushes the tag `v<version>` on `main`.
3. The release workflow verifies and stages the package.
4. On a Mac, the maintainer checks the staged package before approving it:
   - Find the stage ID with:

     ```sh
     npm stage list @sflandergan/nono-paseo
     ```

   - Download the staged tarball with:

     ```sh
     npm stage download <stage-id> --json
     ```

     This needs npm 11.15.0 or newer. Without `--json`, npm shortens the integrity.
   - Compare the printed integrity with the staging job's summary.
   - After the integrity matches, unpack the downloaded tarball into a new directory and install it
     in a separate Paseo home, then complete one sandboxed OpenCode turn:

     ```sh
     mkdir <new-directory>
     tar -xzf <downloaded-tarball> -C <new-directory>
     paseo plugin install <new-directory>/package --home <absolute-paseo-home>
     ```
5. The maintainer approves the staged version on npm with 2FA. Approval publishes it as `latest`,
   which is what `paseo plugin update` offers.
6. The maintainer creates the GitHub release from the tag.

## Versioning before 1.0

Before `1.0`, every release increments the minor version, including fixes, as the
[SemVer FAQ](https://semver.org/#how-should-i-deal-with-revisions-in-the-0yz-initial-development-phase)
recommends. The GitHub release notes name breaking changes, a higher minimum Paseo version, and
wider sandbox access.

## First-time npm setup

This is done once, before the first release. Trusted publishing is tied to this repository, so the
repository must be public first (#58).

- The `sflandergan` account exists and needs 2FA for approvals.
- Stage a sacrificial anchor version by hand once so npm creates the package with its public
  `0.0.0-stage` placeholder. Use a version distinct from the first release, such as `0.0.1`,
  changed only in the generated `dist` manifest so the root `package.json` stays untouched. Run
  from the repository root:

  ```sh
  pnpm build
  (cd dist && npm pkg set version=0.0.1)
  npm stage publish ./dist
  ```

  The command must name `./dist`, because the root `package.json` is private. Leave the anchor
  staged: never approve it, and do not reject it yet. Rejecting the only staged version of a new
  package deletes the placeholder package together with its trusted-publishing configuration, after
  which the release workflow fails authentication. Staging the real first version by hand instead
  also fails: CI cannot stage a version that is already staged.
- Configure trusted publishing for `release.yml`, allowing only staging, with token publishing
  disallowed. Do this immediately, because npm drops unused trusted-publishing configuration after
  two days.
- Run the first release through the release flow above. CI stages the real version alongside the
  pending anchor. When checking the staged packages, approve only the CI-staged release version —
  confirm it with `npm stage view <stage-id>` — and leave the anchor pending.
- After approving the first release, reject the anchor stage. It is safe to remove now that a
  published version keeps the package alive. Then check that `latest` points at the release. If it
  still points at `0.0.0-stage`, run:

  ```sh
  npm dist-tag add @sflandergan/nono-paseo@<version> latest
  ```

- In a fresh Paseo home, install the published package with
  `paseo plugin install npm:@sflandergan/nono-paseo`. Check that `paseo plugin ls` reports
  `running`, then complete one sandboxed OpenCode turn. No automated test covers the `npm:` install.
- Submit `@sflandergan/nono-paseo` to the Paseo plugin registry. The listing is `OVERVIEW.md`, which
  ships in the package.

## When a step fails

- **The tag check or gate fails:** nothing is staged. Fix the problem on `main`, release a new
  version, and never move the tag.
- **Staging fails:** rerun the job against the same tarball.
- **The macOS check fails:** reject the staged version, fix the problem, and release a new version.
- **A published version is broken:** publish a fixed minor version and deprecate the broken one.
  Published versions are never replaced.
- **The registry reviewer objects to the automatic pack pull:** the npm package stays available.
  Requiring a manual `nono pull` becomes a follow-up issue that revisits
  [ADR 0001](adr/0001-automatic-official-pack-bootstrap.md).

## Why it is built this way

Trusted publishing stages without a token, only the staging job can stage, and nothing reaches users
without the maintainer's 2FA approval. See
[ADR 0012](adr/0012-staged-npm-releases.md).
