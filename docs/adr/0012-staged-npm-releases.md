# ADR 0012 — Release through npm with staged, manually approved versions

Status: Accepted 2026-12-28.

## Context

Users installed the plugin by cloning the repository and building it, and Paseo does not update such
directory installs (#56). The plugin decides what sandboxed agents may reach, so a malicious release
would affect every user who updates.

## Decision

The plugin is published as the npm package `@sflandergan/nono-paseo`. Pushing a version tag makes
GitHub Actions run the full verification gate and stage the tested tarball with `npm stage publish`,
using npm trusted publishing. A version reaches users only after the maintainer approves it on npm with
2FA.

Rejected alternatives:

- **Installing from Git.** It needs committed build output or a build on every user's machine, direct
  installs follow the default branch instead of releases, and every registry update has to be submitted
  by hand.
- **Publishing directly from Actions, with or without a GitHub approval.** Control of the GitHub account
  or workflow would be enough to release to every user.
- **Publishing with an npm token.** It is a long-lived secret that can leak.

## Consequences

- Every release needs a manual step, and the maintainer's npm account becomes critical.
- A compromised GitHub account can stage a version but not publish it.
- Staging cannot protect against a harmful change that the maintainer approves.
- Moving to another package name later means moving every user to a new package.
