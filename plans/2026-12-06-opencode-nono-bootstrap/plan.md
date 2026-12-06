# First nono-governed OpenCode plugin Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** Deliver the first usable nono-paseo plugin that launches Paseo's built-in OpenCode agents through nono's official `nolabs-ai/opencode` pack, with Docker integration tests that exercise the installed artifact, a real Paseo daemon, nono, and OpenCode.

**Architecture:** A server-only Paseo plugin registers `agent.open.before`, selects built-in OpenCode opens, derives a canonical workspace scope from the attached workspace (or the requested directory for a standalone agent), checks installed nono prerequisites, and returns a launch-wrap argument array that puts `nono run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT --allow /tmp --` in front of Paseo's OpenCode server command. Source lives in `src/`; a build script generates a runtime-only `dist/` artifact that integration tests install into a disposable Docker daemon driving a deterministic local model endpoint.

**Tech Stack:** TypeScript (NodeNext, strict), Node 26 built-in test runner with native TypeScript stripping, pnpm, `@getpaseo/plugin@0.18.2` and `@getpaseo/client@0.18.2` type-only dev dependencies, `scripts/build.mjs`, Docker with pinned image digests, nono `0.83.0`, pack `nolabs-ai/opencode@0.4.2`, OpenCode `2.3.2`, Paseo `0.18.2`.

## Global Constraints

- `ui-design: not-required`; the feature uses Paseo's existing enable/disable controls and adds no interface.
- Use the supported server-side `agent.open.before` hook and return a launch wrap; keep the built-in OpenCode provider; no client runtime, replacement provider, or Paseo internals.
- Cover every built-in OpenCode open (creation, resume, refresh, import, history, background); other providers unchanged and custom IDs not implicitly classified as OpenCode.
- Use the fully qualified official pack `nolabs-ai/opencode`; initial tested pack release `0.4.2`.
- Tested together: Paseo `0.18.2`, OpenCode `2.3.2`, nono `0.83.0`, pack `0.4.2`; document them and pin them in integration tests. Do not reject an installation solely because its version differs from that baseline.
- Required prefix, one argument array with no shell interpolation: `<absolute-nono> run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT --allow /tmp --`, where `ROOT` is the canonical workspace scope.
- Discover nono through the daemon `PATH` and resolve it to an absolute path; users configure no absolute path. Do not pass nono `--detached`, bare `--allow-cwd`, or OpenCode `--standalone`.
- Never widen access: use the workspace directory, not the repository root, an ancestor, a linked worktree's external `.git` metadata, or the initial `opencode-home` launch directory. Reject an agent directory outside the scope. Symlink enforcement belongs to nono and the OS.
- No automatic installation or updates of nono, OpenCode, or packs; no retries outside the wrap; no credential filtering or proxy configuration in this feature.
- `dist/` is generated and installs as `nono-paseo`; it contains only `paseo-plugin.json`, `index.server.ts`, and `server/...` runtime modules — no tests, fixtures, Docker tooling, dev dependencies, or source checkout. Host-provided SDK modules remain external.
- Manifest `requirements.paseo` is `>=0.18.2`; it must not claim support older than the APIs actually used.
- Docker is the integration runner: no Linux VM fallback, no privileged containers, no disabling seccomp, and no host home, host credentials, or Docker socket mounts. Unsupported kernel capability is a failed gate, never a skipped pass.
- Preserve unrelated launch fields, argument boundaries, and Paseo's non-PTY stream configuration; do not log credentials.
- An absent, disabled, or failed-to-load plugin has no enforcement hook; a `running` status is not proof of a particular sandboxed launch. Enable/disable takes effect through Paseo's reopen lifecycle, not by interrupting a running turn.
- Local-daemon smoke turn requires explicit human authorization to install/enable prerequisites and the plugin there; without it the check is blocked, not passing.

## Stated assumptions (verified and adopted)

These are implementation-level decisions the approved spec leaves to planning; each was checked against upstream contracts or a disposable container on 2026-12-06, and none changes an approved boundary.

- Both pinned base images are Debian 12 bookworm and nono's executable is `/usr/bin/nono`; the multi-architecture index digests are pinned so one Dockerfile works on Intel and Apple Silicon. If a registry retags, re-resolve with `docker buildx imagetools inspect <image>:<tag> --format '{{.Manifest.Digest}}'` and update the pin.
- OpenCode 2.3.2 is installed with the official v2 installer to `$HOME/.opencode/bin`, which is the location the official pack's binary group covers; the binary is then available to the daemon through `PATH`.
- The deterministic model is an OpenAI-compatible custom provider on `127.0.0.1:4099` with `capabilities.tools: true`, driven by a fixture that returns one tool call and then a final message. OpenCode's default permission policy already allows all actions, so no permission or project-discovery workaround is added.
- The worktree fixture is a real linked Git worktree opened through Paseo as a workspace at its worktree directory. The plugin only reads the attached workspace's `directory`, so this exercises the same selection path as a Paseo-created worktree without depending on a generated worktree path.
- The local smoke turn is gated on explicit authorization and is reported as blocked, not passed, when authorization or prerequisites are missing.

## Docs Used

- `docs/agents/planner.md`, `docs/agents/agent-workflow-extension.md`
- `plans/2026-12-06-opencode-nono-bootstrap/spec.md` (approved, finalized 2026-12-06)
- `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`, `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md`
- `docs/adr/index.md`, `docs/LOGGING.md`, `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`
- `.agents/skills/planning-structure/SKILL.md`, `.agents/skills/test-driven-development/SKILL.md`
- Upstream contracts: Paseo hooks/runtime/publishing/CLI/SDK docs, nono profiles/packs/containers docs, OpenCode providers/models/config/permissions docs, and installed `@getpaseo/plugin@0.18.2` declarations.

## Verification Baseline

Repository baseline for every code task: `pnpm run typecheck` and `pnpm test`. Once the artifact exists, also run `pnpm run build`, `pnpm test:integration`, and against the disposable daemon `paseo plugin reload nono-paseo` plus `paseo plugin ls` requiring the exact plugin to be `running`. Sandbox-affecting changes also require an actual sandboxed OpenCode turn and the authorization-gated local smoke turn. Documentation-only changes need no application checks. A narrower explicitly requested check must be reported as such, never silently waived.

Scope note: the Docker environment and the Paseo/OpenCode enforcement suite are kept in this plan rather than split into a separate plan because they are not independently useful — they install and exercise the artifact produced here.

## Tasks

| # | Task | Objective | Primary files | Task-local verification | File |
|---|------|-----------|---------------|-------------------------|------|
| 01 | Scaffold package scripts and build pipeline | Add SDK types, scoped scripts, and a tested runtime-only artifact builder | `package.json`, `tsconfig.json`, `scripts/build.mjs`, `test/build.test.ts`, `test/support/temp.ts` | `pnpm install`, `pnpm run typecheck`, `node --test test/build.test.ts` | [tasks/01-scaffold-build-pipeline.md](tasks/01-scaffold-build-pipeline.md) |
| 02 | Resolve and validate workspace scope | Canonicalize the granted directory and reject inconsistent agent directories | `src/runtime-security/profile-application/scope.ts`, `test/runtime-security/profile-application/scope.test.ts` | focused `node --test`, then `pnpm run typecheck` and `pnpm test` | [tasks/02-resolve-workspace-scope.md](tasks/02-resolve-workspace-scope.md) |
| 03 | Check nono prerequisites and build the launch prefix | Find nono on PATH, verify the installed profile, and emit the exact wrap array | `src/runtime-security/profile-application/nono.ts`, `test/runtime-security/profile-application/nono.test.ts` | focused `node --test`, then `pnpm run typecheck` and `pnpm test` | [tasks/03-check-nono-prerequisites.md](tasks/03-check-nono-prerequisites.md) |
| 04 | Apply the profile wrap to OpenCode launches | Register `agent.open.before`, select OpenCode, preserve fields, and clean up registration | `src/runtime-security/profile-application/hook.ts`, `contribution.ts`, `src/index.server.ts`, `test/runtime-security/profile-application/hook.test.ts`, `entry.test.ts` | focused `node --test`, `pnpm run typecheck`, `pnpm test`, `pnpm run build` | [tasks/04-apply-profile-wrap.md](tasks/04-apply-profile-wrap.md) |
| 05 | Build disposable Docker environment and transport checks | Build the pinned image, fixtures, deterministic model driver, and direct launch-transport assertions | `test/integration/Dockerfile`, `test/integration/container.mjs`, `test/integration/fixtures/*`, `test/integration/transport.test.mjs` | `node --test test/integration/transport.test.mjs` | [tasks/05-docker-transport-checks.md](tasks/05-docker-transport-checks.md) |
| 06 | Drive real sandboxed OpenCode turns through Paseo | Exercise the installed plugin, enforcement, reopen, broken prerequisite, disable/enable, and cleanup | `test/integration/daemon.test.mjs` | `pnpm test:integration` | [tasks/06-daemon-enforcement-turns.md](tasks/06-daemon-enforcement-turns.md) |
| 07 | Document the approved design and setup | Rewrite architecture and README to match implemented behavior | `docs/ARCHITECTURE.md`, `README.md` | full read against the spec and implementation | [tasks/07-document-design-and-setup.md](tasks/07-document-design-and-setup.md) |
| 08 | Complete the authorization-gated local smoke turn | Run one real sandboxed OpenCode turn on the user's daemon only with explicit authorization | no source files | authorization decision plus recorded result | [tasks/08-local-smoke-turn.md](tasks/08-local-smoke-turn.md) |
