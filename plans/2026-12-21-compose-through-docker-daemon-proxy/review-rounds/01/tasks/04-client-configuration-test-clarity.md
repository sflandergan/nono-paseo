# Task 04 — Clear test names and a smaller symlink fixture

## Objective

Rename unclear Docker client configuration and plugin tests after what they observe, and slim
the fixture to one host plugin link that still proves links and grants use the plugin's real
file, not the host's link.

Findings: F5 (test names), D2. PR threads 5008486188, 5008492618, 5008504808.

## Files

- Modify test: `test/runtime-security/docker-access/docker-client-configuration.test.ts`
- Modify test: `test/runtime-security/docker-access/docker-cli-plugins.test.ts`

## Dependencies

Task 01 (rewrote discovery tests and renamed `dockerCliPluginFiles`).

## Steps

- [ ] **Step 1: Slim the fixture.** In `createFixture`, keep `realPlugins/docker-compose` and
  `realPlugins/docker-buildx`, but create a host link only for compose
  (`hostPlugins/docker-compose → realPlugins/docker-compose`); the listing reports buildx at its
  real path directly. Update the `hostPlugins` field comment to "Holds the one host link (compose)
  the fake host Docker CLI reports, standing in for Docker Desktop's `~/.docker/cli-plugins`
  links".
- [ ] **Step 2: Rename tests** (exact new names):

  | Current name | New name |
  |---|---|
  | `preparing the directory links compose and buildx to the real paths behind the host's plugin links` | `a plugin the host Docker CLI reports through a link is linked and granted at its real file` |
  | `listing the host's Docker CLI plugins uses the host's own DOCKER_CONFIG and the real daemon socket` | unchanged |
  | `a host listing without buildx creates no buildx link and warns naming buildx` | `when the host Docker CLI reports no buildx plugin, only compose is linked and a buildx warning is logged` |
  | `a host listing that fails still creates the directory with no plugin links and warns naming compose and buildx` | `when the host Docker CLI plugin listing fails, the directory is created without links and a warning names compose and buildx` |
  | `a host listing that is not JSON leaves no plugin links` | `a host Docker CLI plugin listing that is not JSON leaves the directory without links` |
  | `a host listing that outlasts the remaining time budget stops and leaves the directory created with no links` | `a host Docker CLI plugin listing that outlasts the hook deadline is stopped and leaves the directory without links` |

  In the renamed first test, assert the compose link target and the returned
  `dockerCliPluginFiles` entry equal `realpath(realPlugins/docker-compose)` and differ from
  `hostPlugins/docker-compose`; keep the 0700 mode assertion.
  In `docker-cli-plugins.test.ts`, replace any remaining "host listing" wording with "host
  Docker CLI plugin listing".
- [ ] **Step 3: Verify the real-path assertion bites.** Temporarily make `linkDockerCliPlugin`
  link the reported path instead of the resolved file (or skip resolution in discovery); run
  `node --test test/runtime-security/docker-access/docker-client-configuration.test.ts`; expect
  the renamed first test to fail. Revert; expect pass.
- [ ] **Step 4: Verify.** `grep -n "host listing" test/runtime-security/docker-access/*.test.ts`
  prints nothing; `pnpm run format`, `pnpm run typecheck`, `pnpm test`.
- [ ] **Step 5: Commit:** `Name Docker client configuration tests after what they observe (#40)`
