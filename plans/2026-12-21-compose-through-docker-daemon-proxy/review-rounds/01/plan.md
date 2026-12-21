# Review-fix round 01 — PR #44 Compose through the Docker daemon proxy

## Review context

- PR: https://github.com/sflandergan/nono-paseo/pull/44
  (`feature/40-compose-through-docker-daemon-proxy` → `main`)
- Reviewed range: `origin/main` `4bf3305` … head `a9e05ac`; working tree clean, no
  uncommitted changes included.
- Feedback read: 20 unresolved inline threads (8 outdated plan-task threads already answered
  and verified against the code; 12 new threads mapped below). No conversation comments.
- Approved spec and plan: `../../spec.md`, `../../plan.md`.

## Approved findings and decisions

| ID | Finding / decision | Approved fix |
|---|---|---|
| F1 | `nono.test.ts` test "a Docker client configuration directory gains a read-write grant …" never distinguishes `--allow` from `--read` for the directory | Assert the directory is an `--allow` grant |
| F2 / D4 | Archive logs a failed buildx / Docker client configuration directory removal, then deletes the agent's file anyway; the comments claim the file is kept for retry. A live agent with no saved Docker object has directories but no file | Option A: an opening saves the agent's file before preparing its directories; archive keeps the file when a directory removal fails, so the existing plugin-start clean-up retries |
| F3 | `OUTPUT_LIMIT_BYTES` and the 15 s Docker CLI timeout are defined in several modules ("Define each domain rule and constant once") | One shared definition with its rationale |
| F4 | `selectedDockerCliPluginFrom` mixes parsing and filtering and repeats the plugin names as literals | Separate parse, select, and resolve steps; select by `DOCKER_CLI_PLUGIN_NAMES` |
| F5 / D1 | `dockerCliPluginPath(value)` names a file path generically and types it with a plugin-specific brand; test names say "host listing" | General `FilePath` value object like `DirectoryPath`; discovery returns per plugin a resolved `FilePath` or the reason it is unusable so every warning keeps its cause; rename unclear tests |
| D2 | Symlink fixture in `docker-client-configuration.test.ts` judged heavy | Keep one real-path resolution case through one host link; drop the second link |
| F6 | Integration shell one-liner at `test/integration/scenarios/docker-access.ts:123` | Multi-line commented script |
| F7 | `linkDockerCliPlugins` (43 lines) and `assertComposeLifecycle` (~100 lines) exceed the 40-line rule with no recorded exception | Decompose |
| F8 / D3 | Feature map mixes the buildx fallback into the Docker client configuration bullet | Add "Docker builder (buildx)" and "Docker client configuration" sections in `docs/features/docker-access.md` |
| O1 | Optional: `buildNonoArguments` return block is hard to read | Extract the Docker grant arguments |

## Fix strategy

Task 01 introduces `FilePath` and reshapes plugin discovery first, because Tasks 02 and 04 build
on its types and tests. Task 03 shares host-command limits across the modules Task 01 touched.
Task 05 changes archive and opening behavior independently of the plugin code. Task 06 touches
integration scenarios only; Task 07 updates the docs last so they describe the final behavior.

## Verification baseline

| When | Commands |
|---|---|
| Every task | focused `node --test <file>` named in the task, then `pnpm run format` and `pnpm run typecheck` |
| Tasks 01–05 | `pnpm test` |
| Task 06 | `pnpm run format:check`, `pnpm test`, `pnpm build`, `pnpm test:integration` |
| Task 07 | `pnpm run format:check` (docs-only) |
| Final gate (controller, after Task 07) | `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration` |

`pnpm test:integration` runs the built `dist/` and needs a Docker host able to start the
rootless Docker builder (see `docs/TESTING.md`); report unavailability exactly, never as a pass.

## Task overview

| # | Task | Objective | Primary files | Task-local verification | Link |
|---|---|---|---|---|---|
| 01 | FilePath and plugin discovery | Add `FilePath`; discovery returns a resolved file or an unusable reason per plugin; split parse/select/resolve; decompose linking | `profile-application/file-path.ts` (new), `docker-cli-plugins.ts`, `docker-client-configuration.ts`, `nono.ts`, `apply-profile.ts` + tests | `pnpm test` | [tasks/01-file-path-and-plugin-discovery.md](tasks/01-file-path-and-plugin-discovery.md) |
| 02 | Docker grant arguments | Assert the read-write grant precisely and extract the Docker grant arguments in `nono.ts` | `nono.ts`, `nono.test.ts` | `node --test test/runtime-security/profile-application/nono.test.ts` | [tasks/02-docker-grant-arguments.md](tasks/02-docker-grant-arguments.md) |
| 03 | Host command limits | Define the host-command output limit and Docker CLI timeout once | `host-command-limits.ts` (new), `docker-cli-plugins.ts`, `buildx-builder-definition.ts`, `nono.ts` | `pnpm test` | [tasks/03-host-command-limits.md](tasks/03-host-command-limits.md) |
| 04 | Client configuration test clarity | Rename unclear tests and slim the symlink fixture | `docker-client-configuration.test.ts`, `docker-cli-plugins.test.ts` | the two test files | [tasks/04-client-configuration-test-clarity.md](tasks/04-client-configuration-test-clarity.md) |
| 05 | Archive retry from the agent's file | Save the file before preparing directories; keep it when a directory removal fails | `docker-access.ts`, `agent-docker-objects.ts`, `agent-docker-objects-removal.ts` + `docker-access.test.ts` | `pnpm test` | [tasks/05-archive-retry-from-agent-file.md](tasks/05-archive-retry-from-agent-file.md) |
| 06 | Integration readability | Readable plugin-link script; decompose the Compose lifecycle assertion | `scenarios/docker-access.ts`, `scenarios/docker-compose.ts` | `pnpm test:integration` after build | [tasks/06-integration-readability.md](tasks/06-integration-readability.md) |
| 07 | Feature map sections | Sections for buildx and the Docker client configuration; describe D1 warnings and D4 retry | `docs/features/docker-access.md` | `pnpm run format:check` | [tasks/07-feature-map-sections.md](tasks/07-feature-map-sections.md) |

Dependencies: 02, 03, and 04 follow 01. 05 is independent of 01–04 but runs after them to keep
`docker-access.test.ts` edits serial. 06 is independent. 07 follows 01 and 05.

## Feedback mapping

| Feedback | Claim | Resolution |
|---|---|---|
| 5004777599, 5004791298, 5004806944, 5004850816, 5004952404, 5004972685, 5005067007, 5005073304 (outdated, plan tasks) | Earlier plan review | Already answered; replies verified against the code (`listing` parameter, narrowed exports, renamed tests at `apply-profile.test.ts:627` and `:685`). No task; threads can be resolved |
| 5008126492 `docs/features/docker-access.md:28` | BuildKit fallback misplaced | F8 → Task 07 |
| 5008137324 `docs/features/docker-access.md:1` | Sections or separate docs | D3 → Task 07 (sections in the same doc; separate maps rejected by operator) |
| 5008184600 `volume-route-policies.ts:110` | Can the ownership check still trigger? | No defect: it triggers for an existing volume another owner has (403) and an unparsable name (403); the new 404 only covers valid names the daemon reports missing, matching containers and networks. Answer only, no task |
| 5008212835 `docker-cli-plugins.ts:49` | Origin of the output limit | F3 → Task 03 (copied from `buildx-builder-definition.ts:77`; now defined once with its rationale) |
| 5008222256 `docker-cli-plugins.ts:52` | `value` name; not typed as a path value object | F5 / D1 → Task 01 (`FilePath`, `resolveFilePath(file, fileRole)`) |
| 5008253186 `docker-cli-plugins.ts:103` | Filtering and parsing mixed | F4 → Task 01 |
| 5008340123 `nono.ts:147` | Extract functions from the return block | O1 → Task 02 |
| 5008439554 `test/integration/scenarios/docker-access.ts:123` | Long shell one-liner | F6 → Task 06 |
| 5008486188 `docker-client-configuration.test.ts:128` | Symlink testing overengineered | D2 → Task 04 (keep real-path resolution, one link) |
| 5008492618 `docker-client-configuration.test.ts:168` | Unclear test description | F5 → Task 04 |
| 5008504808 `docker-client-configuration.test.ts:205` | "Host listing" unclear | F5 → Task 04 |
| 5008519155 `nono.test.ts:424` | Where is read-only checked? | F1 → Task 02 (`--read-file` is the read-only file grant; the read-write directory side was unasserted) |

## Not in this round

- Concurrent openings of the same agent can interleave directory recreation
  (`docker-client-configuration.ts:113-114`); whether Paseo opens one agent concurrently is
  unverified. Evidence gap, not an approved fix.
- Manual macOS Docker Desktop acceptance (`../../plan.md` § Controller-owned manual macOS
  acceptance) remains controller-owned and unrecorded.
- No GitHub replies are posted by this round.
