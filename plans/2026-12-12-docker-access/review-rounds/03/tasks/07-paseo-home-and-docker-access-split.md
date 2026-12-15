# 07 — Paseo home and the Docker access split

**Objective:** The Paseo home resolver has its own module, and `docker-access.ts` keeps only the
Docker access lifecycle, with value objects in every exported signature.

**Branch:** `feature/14-docker-access`.

**Findings:** F8 (threads 4921389680, 4921410694, 4921414344, 4921432676), F15 (thread 4921578788).

**Dependencies:** tasks 01–06. No behaviour change: the full unit suite stays green throughout.

**Files:**
- new `src/runtime-security/paseo-home.ts`, `test/runtime-security/paseo-home.test.ts`
- modify `src/runtime-security/profile-application/opencode-runtime-directory.ts` and its test
- split `src/runtime-security/docker-access/docker-access.ts` into the files below
- modify `test/runtime-security/docker-access/docker-access.test.ts`,
  `test/runtime-security/plugin-entrypoint.test.ts`, `src/index.server.ts` if imports change

## F15 — Paseo home

`resolvePaseoHomeDirectory` is defined in `profile-application/opencode-runtime-directory.ts:16`,
and Docker access imports it from there; the Paseo home has nothing to do with OpenCode.
Move `resolvePaseoHomeDirectory` and its private helpers (`readPaseoHome`, `resolvePaseoHome`,
`PASEO_HOME_VARIABLE`) to `src/runtime-security/paseo-home.ts` (header: "Resolves the canonical
Paseo home directory from the trusted plugin environment."). `opencode-runtime-directory.ts`
imports it. Move the tests that only exercise `PASEO_HOME` validation (unset, empty, relative,
symbolic link to a directory) into `test/runtime-security/paseo-home.test.ts`, calling
`resolvePaseoHomeDirectory` directly; keep the runtime-directory tests that need
`runtime/opencode`.

## F8 — Split `docker-access.ts`

Today one 346-line file holds the lifecycle, the per-agent proxy registry, removal of an archived
agent's objects, the plugin-start clean-up, daemon socket availability, and the socket path.

| New file | Owns |
|---|---|
| `docker-access.ts` | `DockerAccess`, `DockerAccessDependencies`, `createDockerAccess` (composition only) |
| `docker-daemon-socket.ts` | `DockerDaemonSocket`, `createDockerDaemonSocket` (availability, reason reported once) |
| `agent-proxy-registry.ts` | `AgentProxyRegistry`, `createAgentProxyRegistry`, `startAgentProxy`, `dockerDaemonProxySocketPath` |
| `agent-docker-objects-removal.ts` | `AgentDockerObjectsRemoval`, `createAgentDockerObjectsRemoval`, the per-kind delete paths |
| `archived-agent-clean-up.ts` | `ArchivedAgentCleanUp`, `createArchivedAgentCleanUp`, `isArchivedOrMissing` |

All under `src/runtime-security/docker-access/`; each file gets a purpose header and follows the
guideline order. Also:
- `dockerSocketPathForAgent(paseoHome: string, agentId: string)` becomes
  `dockerDaemonProxySocketPath(paseoHome: DirectoryPath, agentId: AgentId): UnixSocketPath`;
  update the tests that call it (`plugin-entrypoint.test.ts:12, 200, 244`,
  `docker-access.test.ts:16`) to pass `agentIdFrom("agent-1")` and a `DirectoryPath`.
- `filesFor(paseoHome)` (`:131`) keeps the first home's files and ignores later arguments.
  Replace it with one memoised function without that argument, for example
  `agentDockerObjectsFilesOnce: () => Promise<AgentDockerObjectsFiles>`, which resolves the Paseo
  home and creates the files on first call and returns the same promise afterwards (a rejection
  is not cached).
- The registry variable `proxies` (`:135`) becomes `proxyRegistry`.

## Steps

- [ ] **Step 1:** Move the Paseo home resolver and its tests; `pnpm run typecheck` and `pnpm test`
  exit 0. Commit:
  `git commit -m "refactor: give the Paseo home resolver its own module" -m "Docker access imported it from the OpenCode runtime directory module, which it has nothing to do with."`
- [ ] **Step 2:** Split `docker-access.ts` as tabled, change the signatures, rename `filesFor` and
  `proxies`. `pnpm run typecheck`, `pnpm test`, `pnpm run format`, `pnpm run format:check` exit 0.
  `createDockerAccess` is under 40 lines.
- [ ] **Step 3: Commit.**
  ```bash
  git commit -m "refactor: split Docker access by lifecycle concern" \
    -m "One file held the proxy registry, archived-object removal, plugin-start clean-up and socket path, and passed the agent ID as a plain string."
  ```
