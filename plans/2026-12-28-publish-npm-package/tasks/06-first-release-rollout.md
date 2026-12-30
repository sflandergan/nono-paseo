# Task 06: Release 0.1.0 and list the plugin

**Objective:** After the implementation merges and the repository is public (#58), version 0.1.0 is
staged, approved, installed from npm, and submitted to the Paseo plugin registry.

**Depends on:** Tasks 01–05 merged on `main`; issue #58 (public repository) complete — trusted
publishing is tied to the repository and cannot be configured before it

**Files:** None owned. This task produces no repository change; its only external artifacts are the
npm package, the GitHub release, the registry submission, and one follow-up issue.

**Declarations:** None

**Flow:**

1. **npm account:** confirm the username `sflandergan` is available (or already the maintainer's);
   create the account with 2FA and a separate email alias, because npm can show the account's
   address publicly. If the name is taken, stop: the scope must be decided again before any
   release.
2. **Placeholder stage:** stage a version by hand once so npm creates the package with its public
   `0.0.0-stage` placeholder, then reject that staged version.
3. **Trusted publishing:** configure it for `release.yml`, allowing only staging, and disallow
   publishing with tokens. Do this immediately after step 2 — npm drops the configuration unless
   it is used successfully within two days.
4. **Tag:** confirm `main` carries version `0.1.0` (Task 02 sets it) and push the tag `v0.1.0`.
5. **Workflow:** watch `release.yml` pass the tag check, run the CI gate against the packed
   tarball, and stage in the `id-token: write` job; copy the `sha512-<base64>` integrity from the
   staging job summary.
6. **macOS check:** on a Mac, download the staged tarball with `npm stage download`, confirm its
   integrity matches the job summary character-for-character, install the unpacked directory in a
   separate Paseo home, and complete one sandboxed OpenCode turn. On failure: reject the staged
   version, fix on `main`, and release the next version — never move the tag.
7. **Approve:** approve `0.1.0` on npm with 2FA, which publishes it as `latest`. If `latest` still
   points at the `0.0.0-stage` placeholder afterwards, set the `latest` tag by hand (documented
   in `docs/RELEASING.md`). Then create the GitHub release from the tag.
8. **Install check:** in a fresh Paseo home,
   `paseo plugin install npm:@sflandergan/nono-paseo`; confirm `paseo plugin ls` reports
   `running` and complete one sandboxed OpenCode turn. This `npm:` install path is the one
   property no automated test covers.
9. **Registry:** submit `@sflandergan/nono-paseo` to the Paseo plugin registry (the listing is
   `OVERVIEW.md`, shipped in the package).
10. **Follow-up issue:** create the GitHub issue for the macOS CI job that runs without Docker;
    macOS stays a manual check until it lands.

**Test scenarios:**

By hand, for `0.1.0` only:

- installing through `npm:` into a fresh Paseo home reports `running` and completes a sandboxed
  OpenCode turn
- the integrity printed by `npm stage download` on a Mac matches the staging job summary, and the
  staged tarball's unpacked directory installs and runs before approval

**Constraints:**
- Do not start before #58: the placeholder stage, trusted publishing, and provenance all presume
  the public repository, and the trusted-publishing configuration expires unused after two days.
- A failed macOS check rejects the staged version; it never approves `0.1.0` to unblock the
  calendar. The fix ships as the next version.

**Verify:** `npm view @sflandergan/nono-paseo dist-tags` shows `latest` at `0.1.0`;
`paseo plugin ls` in the fresh home reports `running` after the `npm:` install; the registry
submission is accepted or acknowledged.

**Commit:** None — manual rollout produces no repository change.
