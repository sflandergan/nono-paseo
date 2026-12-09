# First nono-governed OpenCode plugin — Implementation Plan

Working paper, not a status report: keep agent-facing guidance structural and minimal and leave volatile acceptance facts in the evidence artifact.

**Goal:** Deliver an OpenCode-only nono-paseo plugin and prove its filesystem enforcement through real Paseo/OpenCode execution in Docker.

**Architecture:** A server-only plugin applies the official `nolabs-ai/opencode` profile through Paseo's `agent.open.before` hook. It selects the attached workspace directory, validates the requested directory, checks installed prerequisites, and supplies nono launch arguments. Paseo owns the dedicated OpenCode server and lifecycle; nono owns enforcement. esbuild produces the runtime-only artifact from the actual source entry. Testcontainers manages a disposable environment containing real Paseo, the installed artifact, nono, and OpenCode, with a deterministic local model endpoint.

**Tech stack:** Strict TypeScript/NodeNext, Node 26 built-in test runner, pnpm `12.26.0`, TypeScript `7.0.2`, Node types `26.6.11`, esbuild `0.28.2`, Testcontainers `12.2.2`. The compatibility baseline remains Paseo/SDK `0.18.2`, OpenCode `2.3.2`, nono `0.83.0`, and official pack `0.4.2`.

## Constraints

- `ui-design: not-required`. Use Paseo's existing plugin controls; no new interface.
- Implement profile application only. Keep the built-in OpenCode provider and public SDK; no client runtime, replacement provider, policy engine, installer, credential filtering, or extra process-lifecycle layer.
- Use **profile application** in project identifiers and descriptions. Use `applyProfile` and `buildNonoArguments`; retain Paseo's `wrap` field/type names only at the SDK boundary.
- Every built-in OpenCode opening receives the profile, including background/history/resume. Other provider IDs remain unchanged.
- The canonical workspace directory supplies the scope; standalone agents use their requested directory. Reject invalid or outside directories, without granting ancestors, source checkouts, external Git metadata, or Paseo's initial `opencode-home` directory. nono and the OS enforce filesystem access through symlinks.
- Discover nono through daemon PATH. Supply separate executable/arguments without shell interpolation:

```text
<absolute-nono> run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT --allow /tmp --
```

- Preserve unrelated launch settings, the dedicated OpenCode server command, and Paseo's non-PTY stream settings. No nono `--detached`, bare `--allow-cwd`, OpenCode `--standalone`, or retry without nono.
- Prerequisite/launch failures prevent covered execution while the plugin is active. An absent, disabled, or failed-to-load plugin supplies no enforcement hook. Enable/disable affects reopened runtimes, not a turn already executing.
- Keep production code in `src/` and matching unit tests in `test/`. Build `dist/` from one source entry; install only its runtime entry and manifest. Host SDK modules remain external.
- Run integration in Docker through Testcontainers. Keep runtime fixture/worktree creation and disposable daemon state inside the test container. No privileged mode or disabled seccomp. The Paseo/OpenCode container receives no Docker socket, host home, or credentials. Testcontainers' separate trusted cleanup helper may use the Docker socket. Unsupported kernel enforcement is an unavailable/failed gate.
- No standalone binary-transport suite and no smoke test on the user's existing daemon. The real sandboxed turn and plugin reload/status acceptance run in the disposable container.

## Docs used

- [Approved specification](spec.md), `docs/agents/review-plan.md`, `docs/agents/planner.md`.
- `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`, `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md`, `docs/adr/index.md`.
- `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`, `docs/LOGGING.md`.
- Planning-structure, test-driven-development, Paseo-plugin, and verification-before-completion skills.
- [Paseo hooks](https://paseo.sh/docs/plugins/hooks.md), [runtime contract](https://paseo.sh/docs/plugins/reference.md), and pinned SDK declarations during implementation.
- [Testcontainers containers](https://node.testcontainers.org/features/containers/), [image builds](https://node.testcontainers.org/features/images/), and [resource-reaper implementation](https://github.com/testcontainers/testcontainers-node/blob/main/packages/testcontainers/src/reaper/reaper.ts).
- [esbuild build API](https://esbuild.github.io/api/#build).

## Version decisions

Official npm registry checks on 2026-12-06 reported pnpm `12.26.0`, TypeScript `7.0.2`, Node types `26.6.11`, esbuild `0.28.2`, Testcontainers `12.2.2`, and Paseo plugin/client SDKs `0.19.3`. Use the checked developer-tool versions above. Retain the matching Paseo/SDK `0.18.2` and other runtime baseline pins deliberately: changing the compatibility baseline requires runtime validation, not merely selecting the newest release. Never reject a user's installed version solely for differing from that baseline.

## Verification ownership and sequence

Tasks 01–02 run `pnpm run typecheck` and `pnpm test`; Task 02 adds `pnpm run build`. Task 03 creates the integration harness and then runs all four commands, including `pnpm test:integration`. It also runs `paseo plugin reload nono-paseo` and `paseo plugin ls` inside the disposable daemon, requires the exact plugin to be `running`, and completes a real sandboxed OpenCode turn. These are controller-owned final runtime gates; they are not prerequisites for creating the harness in earlier tasks. Task 04 is documentation-only: it updates architecture, README, and the testing authority against implemented behavior and recorded results.

Use test-first development for plugin behavior, with concrete failures and outcomes at the lowest owning layer. Assert the exact nono arguments once; reserve integration for artifact loading, actual enforcement, and lifecycle composition. Do not prescribe tests of library internals, forwarding-only helpers, or missing infrastructure files. Report unavailable checks explicitly; do not claim implementation completion without the Task 03 runtime evidence.

## Tasks

| # | Task | Objective | Primary files | Task-local verification | File |
|---|---|---|---|---|---|
| 01 | Apply the nono profile to OpenCode launches | Implement provider selection, scope validation, prerequisites, and launch arguments | `src/index.server.ts`, `src/runtime-security/profile-application/*.ts`, matching unit tests, package/TS config | Focused `node --test`, `pnpm run typecheck`, `pnpm test` | [tasks/01-apply-opencode-profile.md](tasks/01-apply-opencode-profile.md) |
| 02 | Build the installable plugin | Bundle the actual entry and emit runtime-only metadata | `scripts/build.mjs`, `paseo-plugin.json`, package/ignore files | `pnpm run typecheck`, `pnpm test`, `pnpm run build`; inspect actual output | [tasks/02-build-plugin-artifact.md](tasks/02-build-plugin-artifact.md) |
| 03 | Verify profile application with Testcontainers | Prove allowed/denied file copies, additional filesystem enforcement, reopening, failure, and plugin controls | `test/integration/Dockerfile`, `profile-application.test.ts`, three fixture files, package/TS config | `pnpm run typecheck`, `pnpm test`, `pnpm run build`, `pnpm test:integration`, container-targeted runtime acceptance | [tasks/03-verify-profile-application.md](tasks/03-verify-profile-application.md) |
| 04 | Document installation and the security boundary | Describe implemented behavior; keep guidance structural and minimal and leave volatile acceptance facts in the evidence artifact | `docs/ARCHITECTURE.md`, `README.md`, `docs/TESTING.md` | Full-content comparison against spec, implementation, and runtime evidence | [tasks/04-document-plugin.md](tasks/04-document-plugin.md) |
