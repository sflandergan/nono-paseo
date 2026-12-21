# Docker Compose through the Docker daemon proxy Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** A sandboxed agent of a supported provider can run `docker compose up -d --wait`, `ps`,
`port`, `logs`, `build`, and `down --volumes --remove-orphans` for a compose project built only
from its own Agent Docker objects, on any host where the host's Docker CLI finds the compose and
buildx Docker CLI plugins (Docker Desktop on macOS, Homebrew with `cliPluginsExtraDirs`, Linux
system plugin directories), verified by the Docker integration suite.

**Architecture:** Three changes inside the existing Docker access area
(`src/runtime-security/docker-access/`); no new bounded context. (1) Each launch prepares a
per-agent Docker client configuration directory beside `buildx/`, holding `cli-plugins/` symlinks
to the real paths of exactly the host's `compose` and `buildx` Docker CLI plugins, discovered
concurrently with the buildx builder definition through host `docker info`; the launch grants it
read-write, grants each linked real path read-only, and sets `DOCKER_CONFIG` to it.
(2) The volume inspect/remove route policies answer a missing volume as not-found (404) so
Compose can create named volumes. (3) The integration image stops installing plugins in a
sandbox-readable directory and a new `docker-compose` scenario proves the supported lifecycle.

**Tech Stack:** TypeScript (ESM, Node.js built-in test runner with type stripping), Paseo plugin
SDK (`@getpaseo/plugin/server`), nono 0.83 launch arguments (`--allow`, `--read-file`,
`--allow-unix-socket`), Docker CLI 29 (`docker info`, compose and buildx Docker CLI plugins).

## Global Constraints

Copied from the approved spec (`spec.md`); every task implicitly includes this section.

- Supported compose lifecycle: `docker compose up -d --wait`, `ps`, `port`, `logs`, `build`, and
  `down --volumes --remove-orphans`, for a compose project built only from the agent's own
  Agent Docker objects.
- Docker client configuration directory: `<PASEO_HOME>/nono-paseo/docker/agents/<agent path key>/docker-config/`,
  beside `buildx/` and the agent's Docker objects file; deleted and recreated at each launch with
  mode `0700`; removed on archive alongside the buildx directory; granted read-write (`--allow`);
  `DOCKER_CONFIG` set to it whenever it was created.
- `DOCKER_CONFIG` depends only on the directory having been created, independent of the buildx
  builder definition. `BUILDX_CONFIG` and `BUILDX_BUILDER` keep pointing at `buildx/` and are set
  only when the buildx builder definition was written; without it the launch keeps
  `DOCKER_BUILDKIT=0`.
- Links: exactly `compose` and `buildx` — `docker-config/cli-plugins/docker-<name>` → the real
  path reported by the host's Docker CLI (resolved with `realpath`); plugins reported with an
  error, missing plugins, and every other plugin are not linked; each linked real path gets one
  read-only `--read-file` grant.
- Invariant: host-side code never runs the Docker CLI with a per-agent `DOCKER_CONFIG`; host-side
  `docker info` and `docker buildx create` use the host's own configuration (daemon environment
  as-is, only `DOCKER_HOST` pinned to the real daemon socket).
- Discovery runs concurrently with writing the buildx builder definition, within the existing
  hook deadline.
- Volume answers: the agent's volume → allow; no volume of that name exists → deny not-found
  (404) `no such volume: <name>`; the volume exists but is not the agent's → deny forbidden (403)
  `volume "<name>" does not belong to this agent` (unchanged).
- No failure refuses a launch. Every warning is prefixed `nono-paseo:`.
- Non-goals: no host bind mounts of any kind, including compose file-backed `secrets:`/`configs:`
  (#24); no Docker CLI plugins other than compose and buildx; no read access under the host's
  `~/.docker`; no widening of the Docker request policy beyond fitting an existing route to what
  compose actually sends — any widening found during implementation (for example a new accepted
  body field such as `CheckDuplicate`) is brought back to the user before it is added; no TCP
  `DOCKER_HOST` (#23); no per-project Docker access configuration (#19).
- If the read-only single-file grant cannot execute the linked binary (Landlock `EXECUTE` on
  Linux, Seatbelt `process-exec` on macOS), implementation stops and the grant choice returns to
  the user; no broader grant is substituted silently.
- No state migration: existing agents get `docker-config/` at their next opening; `buildx/` and
  the Agent Docker objects file are unchanged; archive removes both directories.
- Rollback: revert the change. Leftover `docker-config/` directories are then unused and are not
  removed on archive; they hold only links and agent-written client state.
- UI design: the spec declares `ui-design: not-required` (runtime/plugin change, no presentation
  surface); this plan follows the standard path with no UI-design artifacts.
- Gate (from `docs/TESTING.md`): `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`,
  `pnpm build`, `pnpm test:integration`. A gate passes only when its commands run and pass; an
  unavailable command is reported with the exact command and exit code, never silently skipped.

## Domain model

One glossary term per row (`docs/contexts/runtime-security/CONTEXT.md`); new terms were added
with the spec and are committed. No glossary or ADR change is deferred by this plan.

| Glossary term | Implementing module(s) | Types / value objects |
|---|---|---|
| Docker CLI plugin | `src/runtime-security/docker-access/docker-cli-plugins.ts` (new) | `DockerCliPlugin`, `DockerCliPluginName`, `DOCKER_CLI_PLUGIN_NAMES` (new); `DockerCliPluginPath` (new value object, created only by `dockerCliPluginPath`) |
| Docker client configuration directory | `src/runtime-security/docker-access/docker-client-configuration.ts` (new) | `DockerClientConfigurationDirectory` (new: the prepared `path` plus the linked `dockerCliPluginPaths`); `DirectoryPath` reused, new role `"Docker client configuration directory"` in `directory-path.ts` |
| Docker daemon proxy | unchanged (`docker-daemon-proxy/`, `agent-launch-docker-access.ts` gains one field) | `UnixSocketPath` reused |
| Agent Docker object (volume) | `request-policy/route-policies/volume-route-policies.ts` | `VolumeName` reused |
| Docker request policy / Docker route policy | `volume-route-policies.ts` `decide` | `Deny`/`deny` reused; `ResolvedDockerObjects.volumeExists` reused |

Value-object rule (`docs/CODING_GUIDELINES.md`): exported signatures never pass a validated path
as a plain `string`; `DockerCliPluginPath` follows the `UnixSocketPath`/`VolumeName` pattern
(branded type, single validating constructor at the boundary that owns the input).

## Resolved decisions (no open questions)

Verified against the codebase and the host during planning; implementers do not re-decide these.

- **Plugin listing format:** `docker info --format '{{json .ClientInfo.Plugins}}'`. Verified on
  the planning host (Docker 29.10.2): stdout is a JSON array of objects with `Name` and absolute
  `Path`; an errored plugin carries a non-empty `Err`. JSON keeps paths with spaces and error
  text unambiguous, unlike a range template. The spec's architecture requires listing the host
  CLI's plugins and ignoring errored entries; it does not mandate the range template it cites as
  measurement evidence.
- **`docker info` timeout:** 15,000 ms, capped by the remaining hook deadline — the same constant
  pattern as `BUILDX_CREATE_TIMEOUT_MS` in `buildx-builder-definition.ts` (measured host listing
  is ≈0.5 s; the deadline cap is the real bound).
- **Selected-plugin order:** `compose` then `buildx` (`DOCKER_CLI_PLUGIN_NAMES` order),
  independent of listing order; first reported entry per name wins; identical real paths are
  granted once.
- **Exported surface (PR #44 review):** `docker-client-configuration.ts` exports only
  `setupDockerClientConfiguration` (checks the daemon socket, creates the directory, links the
  Docker CLI plugins, returns `DockerClientConfigurationDirectory | null`),
  `removeDockerClientConfigurationDirectory`, and the result type. `docker-cli-plugins.ts`
  exports only what the other module needs: `discoverDockerCliPlugins` and the plugin name, path,
  and plugin types. Listing parsing is private and tested through `discoverDockerCliPlugins`;
  profile application turns the returned result into the `--allow` and `--read-file` grants and
  `DOCKER_CONFIG`.
- **Sandbox cannot read the integration image's plugin directory:** the nono profile comes from
  the upstream pack `nolabs-ai/opencode`, which is not in the repository, so Task 04 asserts the
  precondition inside a sandboxed turn instead of assuming it.
- **Volume lookup already exists:** `dockerObjectReferencesInPath`
  (`docker-route-path.ts:141`) already adds a path volume name to `references.volumeNames`, and
  `resolveVolumes` (`docker-object-resolution.ts:123`) already answers existence through
  `ResolvedDockerObjects.volumeExists`. Task 01 changes only the route policy's `decide` step;
  no route-path or resolver change is needed.
- **Manual macOS acceptance** (spec: not covered by CI) is controller-owned (see
  § Controller-owned manual macOS acceptance below), never a worker step: run it in an
  already-running user-provided session on a Docker Desktop host when available and report
  the outcome; never claim it passed unrun, and never fabricate a `HOME` or start servers to
  simulate it.
- **Stop conditions** (spec Risks): if `--read-file` execution is denied on Linux (integration)
  or macOS (manual), or if Compose sends a request whose fix would widen the policy, stop that
  task, report the exact denial, and return to the user. Fitting an existing route is in scope.

## Docs used

- Approved spec: `plans/2026-12-21-compose-through-docker-daemon-proxy/spec.md`
- Role and repo rules: `docs/agents/planner.md`, `docs/CODING_GUIDELINES.md`, `docs/LOGGING.md`
  (file is a stub heading only), `docs/TESTING.md`, `AGENTS.md`
- Architecture and capability maps: `docs/ARCHITECTURE.md`, `docs/features/index.md`,
  `docs/features/docker-access.md`, `docs/features/profile-application.md`
- Domain language: `CONTEXT-MAP.md`, `docs/contexts/README.md`,
  `docs/contexts/runtime-security/CONTEXT.md`
- Decisions: `docs/adr/index.md`, `docs/adr/0007-docker-cli-plugins-through-per-agent-client-configuration.md`
  (plus 0003/0004 as cited by the spec)
- Not loaded: `docs/CI.md` (no `.github/` workflow change), `docs/agents/agent-workflow-extension.md`
  (no workflow/agent/skill adaptation)

## Verification baseline

| When | Commands |
|---|---|
| Every task | focused `node --test <file>` per the task steps, then `pnpm run format` and `pnpm run typecheck` |
| Tasks 01–03 | `pnpm test` (full unit suite) |
| Tasks 04–05 (each, in order) | `pnpm run format`, `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration` |
| Task 06 | `pnpm run format:check`, `pnpm run typecheck` (docs-only) |
| Final gate (controller, after Task 06) | `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration` |

`pnpm test:integration` runs the built `dist/`, so build first. It needs a Docker host able to
start the rootless Docker builder (see `docs/TESTING.md`); report unavailability exactly.

## Task overview

| # | Task | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|---|
| 01 | Volume inspect/remove not-found | Answer a missing volume as 404 `no such volume: <name>` so Compose can create named volumes | `volume-route-policies.ts`, `volume-route-policies.test.ts` | `node --test …/volume-route-policies.test.ts` | [tasks/01-volume-inspect-remove-not-found.md](tasks/01-volume-inspect-remove-not-found.md) |
| 02 | Docker client configuration directory | List the host's Docker CLI plugins and prepare the per-agent directory with compose/buildx links | `docker-cli-plugins.ts`, `docker-client-configuration.ts`, `directory-path.ts` (new + 2 tests) | `node --test …/docker-cli-plugins.test.ts …/docker-client-configuration.test.ts` | [tasks/02-docker-client-configuration-directory.md](tasks/02-docker-client-configuration-directory.md) |
| 03 | Launch wiring | Carry the directory and plugin grants through Docker access, profile application, the nono launch vector, environment, and archive removal | `agent-launch-docker-access.ts`, `docker-access.ts`, `apply-profile.ts`, `nono.ts`, `agent-docker-objects-removal.ts` + 4 test files | `pnpm test` | [tasks/03-launch-wiring-docker-client-configuration.md](tasks/03-launch-wiring-docker-client-configuration.md) |
| 04 | Integration image and plugin-link integrity | Plugins only in a sandbox-unreadable directory; `docker-access` proves `DOCKER_CONFIG` ≠ `BUILDX_CONFIG`, link read-only integrity, and the new write-grant expectation | `test/integration/Dockerfile`, `scenarios/docker-access.ts`, `support/nono-policy.ts` | `pnpm test:integration` after build (full gate) | [tasks/04-integration-image-link-integrity.md](tasks/04-integration-image-link-integrity.md) |
| 05 | Integration Compose scenario | New `docker-compose` scenario proves the supported lifecycle and the file-backed-secret refusal | `scenarios/docker-compose.ts` (new), `profile-application.test.ts` | `pnpm test:integration` after build (full gate) | [tasks/05-integration-compose-scenario.md](tasks/05-integration-compose-scenario.md) |
| 06 | Documentation | Document the client configuration directory, plugin links, supported Compose boundary, and ADR 0007 in the feature map, architecture, and testing docs | `docs/features/docker-access.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md` | `pnpm run format:check`, `pnpm run typecheck` | [tasks/06-integration-docs.md](tasks/06-integration-docs.md) |

Dependencies: 01 is independent. 02 is independent of 01. 03 consumes 02's
`DockerClientConfigurationDirectory`. 04 consumes 01 and 03. 05 consumes 04. 06 consumes 05.
(The original single Task 04 was split after a BLOCKED attempt drifted: its gate blocker sat
in `support/nono-policy.ts`, which the original file list omitted; its prescribed scenario
snippets mismatched the reserved-name rule, the actual refusal text, and a leftover network;
and its manual-acceptance step invited unbounded environment fabrication. The manual step is
now controller-owned, below.)

## Controller-owned manual macOS acceptance (not a worker task)

Spec: on macOS with Docker Desktop, in a sandboxed supported-provider turn, `docker compose
version` and `docker buildx version` succeed and the Task 05 project comes up and down; this
settles whether nono's `--read-file` grant lets a plugin under `/Applications/Docker.app`
execute. This is **never** dispatched to an `implement-task` worker and must not be
simulated by fabricating a `HOME`, copying `~/.docker`, or starting a Paseo daemon, model
server, or `opencode serve`. The controller runs it only in an already-running,
user-provided Paseo session on a Docker Desktop host, or records it as not run with the
reason. A prior attempt's partial evidence (links formed to `/Applications/Docker.app`
plugins; no execution denial observed; agent creation failed on a fabricated temp `HOME`) is
not acceptance and must not be reported as a pass.
