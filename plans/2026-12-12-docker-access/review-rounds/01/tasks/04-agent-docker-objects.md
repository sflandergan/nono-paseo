# 04 — Agent Docker objects

**Objective:** An agent's Docker objects are a typed aggregate (`AgentDockerObjects`) with `has`/`add`/`remove`, and saving it to its per-agent JSON file is a separate module, replacing `AgentDockerResources` and its store.

**Branch:** `feature/14-docker-access`.

**Findings:** F3, F4, F7 (reservation side), F9; feedback T-agent-docker-resources:29/80/81/87/106/164, T-plan01:408.

**Files:**
- Create: `src/runtime-security/docker-access/agent-docker-objects.ts` (aggregate, no I/O)
- Create: `src/runtime-security/docker-access/agent-docker-objects-file.ts` (persistence)
- Delete: `src/runtime-security/docker-access/agent-docker-resources.ts` (`git rm`)
- Move/rename test: `test/runtime-security/docker-access/agent-docker-resources.test.ts` → `agent-docker-objects.test.ts` (`git mv`), plus `agent-docker-objects-file.test.ts` for persistence-only cases
- Modify: every importer (`docker-access.ts`, `proxy.ts`, `proxy-responses.ts`, policy modules via the `AgentResourceView` interface in `decisions.ts`)

**Dependencies:** task 03 (value objects).

## Target design

**Aggregate** (`agent-docker-objects.ts`) — one agent's Docker objects, the sole authority for what
the agent may reach. No exec state (task 05 removes exec tracking; until then keep the exec map
here, typed `ExecId → ContainerId`, and delete it in task 05).

```ts
export interface AgentDockerObjects {
  readonly agentId: AgentId;
  has(object: ContainerId | NetworkId | VolumeName): boolean;   // or hasContainer/hasNetwork/hasVolume — pick one form and use it everywhere
  add(object: AgentDockerObject): Promise<void>;
  remove(object: AgentDockerObject): Promise<void>;
  containers(): readonly ContainerId[];
  networks(): readonly NetworkId[];
  volumes(): readonly VolumeName[];
  /** Reserves the next generated name for an anonymous volume; the reservation is saved with the next change. */
  reserveAnonymousVolumeName(): VolumeName;
}
export type AgentDockerObject =
  | { readonly kind: "container"; readonly id: ContainerId }
  | { readonly kind: "network"; readonly id: NetworkId }
  | { readonly kind: "volume"; readonly name: VolumeName };
```

Because `ContainerId` and `NetworkId` are distinct brands over strings, `has` must dispatch by an
explicit kind, not by runtime string shape; prefer `hasContainer(id: ContainerId)`,
`hasNetwork(id: NetworkId)`, `hasVolume(name: VolumeName)` if a single `has` would need shape
guessing. Removing a container no longer cascades to exec state after task 05.

The anonymous-volume name format stays `nono-paseo-<AgentPathKey>-anon-<n>` so existing volumes keep
their names. `reserveAnonymousVolumeName` is called by the Docker daemon proxy when it forwards an
allowed container create (task 07 makes the policy only *propose* how many names it needs), not by
the policy.

**Persistence** (`agent-docker-objects-file.ts`) — loads, saves, lists, and deletes the per-agent
file `<directory>/<AgentPathKey>.json` (mode 0600, directory 0700, write to a temporary file then
rename). The file format is unchanged (`agentId`, `containers`, `networks`, `volumes`,
`anonymousVolumeCount`), so existing files keep loading. Parsing turns each entry into a value
object with the task-03 constructors; an invalid entry makes the whole file unreadable (loaded as
empty, reported once — fail closed, as today).

```ts
export interface AgentDockerObjectsFiles {
  /** Every caller in this process gets the same instance per agent. */
  load(agentId: AgentId): Promise<AgentDockerObjects>;
  agentsWithFiles(): Promise<readonly AgentId[]>;
  delete(agentId: AgentId): Promise<void>;
}
/** Files live under `<paseoHome>/nono-paseo/docker/agents/`, created on first use. */
export function agentDockerObjectsFiles(paseoHome: DirectoryPath, logger: DockerAccessLogger): AgentDockerObjectsFiles;
```

The module derives its directory from the Paseo home (moving `agentDockerResourceDirectory` out of
`docker-access.ts`), so no raw directory string crosses the boundary. Tests pass a temporary
directory through `resolveDirectoryPath`.

- Name the in-flight load cache `loadsInProgress` (not `pending`).
- Replace `RecordWarning` with a logger port shared across Docker access:
  `export interface DockerAccessLogger { warn(message: string): void }` in
  `src/runtime-security/docker-access/docker-access-logger.ts` (create it here; tasks 08–09 reuse it).
  Messages keep the `nono-paseo:` prefix and keep saying what failed and for which file or agent.
- Saves stay serialised and never reject (a full disk must not crash the Paseo daemon); document
  that on the function that does it.
- Split today's 54-line `createAgentDockerResources`: the aggregate's in-memory sets, the save
  queue, and the file parsing are separate functions, each under 40 lines.

## Steps

- [x] **Step 1: Move the tests.** `git mv` the test file, rename imports/identifiers to the new
  names and value objects (use 64-hex fixture IDs built by a helper, e.g. `containerIdFixture("a")`
  → `"a".repeat(64)`). Keep every existing assertion. Split pure persistence cases (private
  directory, concurrent changes leave one complete file, a failed save is reported and later saves
  succeed, unreadable file treated as empty) into `agent-docker-objects-file.test.ts`. Add:
  "a saved file with a container name instead of a full ID is unreadable and treated as empty".
  Run `pnpm test` — fails (modules missing).

- [x] **Step 2: Implement** both modules and the logger port per the design above.

- [x] **Step 3: Adopt.** Update importers to `AgentDockerObjects` and the files module; replace the
  `AgentResourceView` interface in `decisions.ts` with `AgentDockerObjects` (or a `Pick<>` of its
  read members). `git rm src/runtime-security/docker-access/agent-docker-resources.ts`.
  `grep -rn "AgentDockerResource\|RecordWarning\|shortAgentHash\|AgentResourceView" src test` prints nothing.

- [x] **Step 4: Verify.** `pnpm run typecheck` and `pnpm test` exit 0. No function in the two new
  modules exceeds 40 physical lines.

- [x] **Step 5: Commit.**
  ```bash
  git add -A src test
  git commit -m "refactor: model an agent's Docker objects as a typed aggregate"
  ```
