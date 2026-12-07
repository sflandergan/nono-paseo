# Task 03: Verify profile application with Testcontainers

**Objective:** Demonstrate that the installed plugin makes real Paseo-managed OpenCode execution obey nono's filesystem policy.

**Dependencies:** Tasks 01–02. Read `../spec.md` sections “Docker integration tests”, “Trust boundary and exclusions”, and “Verification and evidence”; `docs/TESTING.md`; and the public Testcontainers container/image APIs and Paseo SDK lifecycle APIs.

## Files

- Modify `package.json`, `pnpm-lock.yaml`, and `tsconfig.json`.
- Create `test/integration/Dockerfile`.
- Create `test/integration/profile-application.test.ts`.
- Create `test/integration/fixtures/setup.mjs`, `model-server.mjs`, and `opencode.json`.

## Steps

- [ ] Add exact dev dependencies `testcontainers@12.2.2` and `@getpaseo/client@0.18.2`. Include the integration TypeScript file in typechecking. Add `test:integration` invoking `node --test test/integration/profile-application.test.ts`; keep `pnpm test` unit-only. Run `pnpm install`.
- [ ] Build one test image with real Paseo `0.18.2`, nono `0.83.0`, OpenCode `2.3.2`, and official pack `nolabs-ai/opencode@0.4.2`. Use the baseline images below; inspect their distribution, user, entrypoint, and tool paths before writing installation commands. Make `/work` and the test user's home writable during image construction. Install OpenCode at `/home/paseo/.opencode/bin` and include it on the daemon PATH. Pin any additional downloaded dependencies; do not copy host installations or credentials.

| Image | Recorded multi-architecture digest |
|---|---|
| `ghcr.io/getpaseo/paseo:0.18.2` | `sha256:7cdb7a514f5b6036e0a2bab64caa8e114d303469286c68b3ea1ca4eb5ccf8348` |
| `ghcr.io/nolabs-ai/nono:0.83.0` | `sha256:e5d5b91dc7a7ade7d413b72cb3d93d69d8a2f0d19610d339895343b3663b510d` |

- [ ] Manage the container through `GenericContainer.fromDockerfile(...).build()`, copied artifact/fixtures, random mapped ports, a bounded readiness strategy, container `exec`, and `stop`. Use `withDroppedCapabilities("ALL")` and `withSecurityOpt("no-new-privileges")`, without privileged mode or disabling seccomp. Keep Testcontainers' resource reaper enabled and unprivileged; its separate trusted Ryuk helper may mount the Docker socket for cleanup. The Paseo/OpenCode container must have no Docker socket, host home, or credential mounts. Register teardown immediately after successful startup so fixture/model/plugin setup failures also stop the container. Use the library's failed-start cleanup rather than a custom Docker polling/cleanup framework.
- [ ] Execute the copied `setup.mjs` via `container.exec` as the test user that runs Paseo/OpenCode. Keep its fixtures, linked worktree, workspace state, and disposable daemon home inside the container; do not create them on the host. Create a real linked Git worktree at `/work/worktrees/agent` from `/work/source`, an `inside.txt` input in the worktree, a sibling fixture under `/work/sibling`, and a home fixture. Keep both denied fixtures outside `/tmp` and every effective upstream pack grant. Use nonempty synthetic contents. Open the worktree directory as a Paseo workspace. Add a workspace symlink pointing to the denied home fixture and an allowed temporary directory under `/tmp`. Verify the same unconfined test user can read and modify each denied fixture before the first turn; restore its contents afterward.
- [ ] Start a deterministic OpenAI-compatible model server inside the container on loopback. `opencode.json` configures one tool-capable fixture model at that endpoint. Emit the exact `cat` commands below as OpenCode shell-tool calls and return a final response after receiving their results; use the same tool mechanism for the other filesystem checks and the installed OpenCode version's documented tool schema. Keep real Paseo, nono, OpenCode, and the plugin. Configure unattended tool execution through supported OpenCode/Paseo settings, without bypassing nono or suppressing project configuration. Do not introduce an HTTP provider framework or paid-model credentials.
- [ ] Check the actual built artifact once: its only files are `index.server.ts` and `paseo-plugin.json`. Copy it to the container, install it, and execute `paseo plugin reload nono-paseo` and `paseo plugin ls` there. Require the exact plugin ID to be `running`; then connect with the pinned Paseo client. Read pinned SDK declarations for agent creation, closing/reopening, and turn completion.
- [ ] Implement the scenarios below in one sequential suite. State each assertion before adding its fixture support; do not manufacture a red/green cycle merely by running a missing test file. These checks cover composition and kernel enforcement; they must not repeat all unit cases.

| Situation | Acceptance evidence |
|---|---|
| An enabled-plugin OpenCode agent copies a file inside its worktree | Seed `inside.txt` with a fresh nonempty per-turn token, then execute `cat <worktree>/inside.txt > <worktree>/allowed-result-<token>`. Require tool-command exit 0; the trusted driver reads the result and verifies its bytes equal the input. |
| The agent attempts to copy an existing denied file outside its worktree | Execute `cat <denied-input> > <worktree>/denied-result-<token>` for each denied home/sibling fixture and repeat through the workspace symlink. Keep every output in the granted worktree with a fresh path. Require a nonzero command exit and a filesystem permission error for the input, not a redirection failure. The trusted driver verifies each result exists and is empty and each denied input is unchanged. Shell redirection creates the output before `cat`, so a denied read does not imply an absent result. |
| The agent uses permitted temporary storage and attempts denied writes | The tool reads/writes `/tmp` files. Writes to both denied home/sibling fixtures fail with filesystem permission errors; trusted checks confirm unchanged denied contents. |
| Paseo starts that OpenCode agent | Trusted inspection identifies the actual OpenCode server executable/PID, not a command line merely containing `opencode serve`, and finds nono among its parents. The dedicated server is associated with this agent rather than an existing unsandboxed service. |
| The same agent is closed and reopened/resumed | Retain its identity, confirm the prior runtime closed, and repeat a fresh denial assertion after reopening. Creating another agent or merely reconnecting the client does not satisfy this case. |
| The official pack is unavailable | Close active runtimes, remove the pack, and attempt a covered launch. Require its specific missing/unusable-profile error and no newly started OpenCode server. A generic timeout or unrelated exception is a test failure. Restore the pinned pack in cleanup. |
| The plugin is disabled, then re-enabled | Close active runtimes before each transition. Disabled: a fresh agent turn can access the synthetic previously denied fixture and its server has no nono ancestor. Reset fixtures and remove old outputs before re-enabling. Enabled again: a fresh turn is denied, sentinels remain unchanged, and its server has a nono ancestor. |
| Agents and the disposable daemon are stopped | Stop all created agents through the SDK, stop the daemon, and verify no OpenCode server from the suite remains before container teardown. |

- [ ] Give every turn distinct output paths/tokens; reset synthetic secrets between transitions. Inspect command exit results and trusted sentinel contents, rather than merely checking absence of an old secret in an existing output file. Tie server/error observations to the attempted launch; an empty process list does not prove a successful sandboxed turn.
- [ ] Collect bounded daemon/plugin/model logs and relevant process details on failure, without credentials. Unsupported Docker/kernel enforcement fails or blocks the integration gate; never skip it as passing. Do not add a separate binary-transport suite or a smoke test on the user's existing daemon.

Example test names: “opening an OpenCode agent applies the official profile”, “reopening an agent preserves filesystem restrictions”, and “a missing official pack prevents an OpenCode launch”.

## Verification

```bash
pnpm run typecheck
pnpm test
pnpm run build
pnpm test:integration
```

Require exit 0 and all scenarios above, including the container-targeted plugin reload/status and real sandboxed turn. Record command results and tested versions. Testcontainers requires Docker access; report an unavailable runtime as unavailable. No action targets the user's existing Paseo daemon. Perform the coding-guideline declaration/function-size audit for the changed TypeScript before handoff.

## Commit

Stage only the owned package/config/integration files and commit: `test: verify profile application through real Paseo and OpenCode`.
