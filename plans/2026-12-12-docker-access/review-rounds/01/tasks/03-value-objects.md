# 03 — Docker access value objects

**Objective:** Every identifier, API version, and socket path in Docker access is a value object (a branded type created only by a validating constructor), so swapped arguments and name-for-ID fallbacks no longer compile.

**Branch:** `feature/14-docker-access`.

**Findings:** F4; feedback U1a, T-agent-docker-resources:29/80/106, T-container-access:45, T-plan01:476, T-plan02:13/717.

**Files:**
- Create: `src/runtime-security/agent-id.ts`
- Create: `src/runtime-security/docker-access/docker-object-id.ts`
- Create: `src/runtime-security/docker-access/docker-object-reference.ts`
- Create: `src/runtime-security/docker-access/volume-name.ts`
- Create: `src/runtime-security/docker-access/unix-socket-path.ts`
- Create: `src/runtime-security/docker-access/agent-path-key.ts`
- Modify (rewrite): `src/runtime-security/docker-access/docker-api-version.ts`
- Create tests: `test/runtime-security/agent-id.test.ts`, `test/runtime-security/docker-access/value-objects.test.ts`
- Modify: `package.json` `test` glob to also run `test/runtime-security/*.test.ts`
- Modify: callers of `docker-api-version.ts` and `shortAgentHash` only as far as needed to compile (full adoption happens in tasks 04–09)

**Dependencies:** task 02.

## Pattern

Follow `src/runtime-security/profile-application/directory-path.ts`: a `declare const xBrand: unique
symbol;` brand, `export type X = string & { readonly [xBrand]: "X" }`, and constructors that are
the only place a cast to `X` appears. Constructors for untrusted input return `X | null` (the
caller turns `null` into a deny or a warning); constructors for values the plugin itself produces
or that must be valid throw an `Error` naming the value's role, never echoing secrets. Each type has
a JSDoc stating what it guarantees and where it may be created. No classes, no enums.

## Value objects

| Type | Module | Constructor(s) | Rule |
|---|---|---|---|
| `AgentId` | `agent-id.ts` | `agentIdFrom(value: string): AgentId` (throws on empty) | Paseo agent identity; created at the hook boundary and when reading the agent's saved file |
| `ContainerId` | `docker-object-id.ts` | `parseContainerId(value: unknown): ContainerId \| null` | `/^[0-9a-f]{64}$/` — Docker object ID of a container; only from daemon answers or the saved file |
| `NetworkId` | `docker-object-id.ts` | `parseNetworkId(value: unknown): NetworkId \| null` | `/^(?:[0-9a-f]{64}\|[0-9a-z]{25})$/` (local and swarm-scoped IDs) |
| `ExecId` | `docker-object-id.ts` | `parseExecId(value: unknown): ExecId \| null` | `/^[0-9a-f]{64}$/` |
| `ContainerReference`, `NetworkReference` | `docker-object-reference.ts` | `containerReference(value: string): ContainerReference \| null`, `networkReference(value: string): NetworkReference \| null` | Docker object reference from an untrusted client: non-empty, no `/`, `\`, NUL. Distinct brands so a network reference can never be resolved as a container. A reference is never accepted where an ID is expected. |
| `VolumeName` | `volume-name.ts` | `parseVolumeName(value: unknown): VolumeName \| null` | Docker's rule `/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/`; volumes are identified by name |
| `DockerApiVersion` | `docker-api-version.ts` | `parseDockerApiVersion(value: unknown): DockerApiVersion \| null`; `compareDockerApiVersions(a, b)`, `olderDockerApiVersion(a, b)`; `REVIEWED_DOCKER_API_VERSION: DockerApiVersion` (`"1.56"`) | `/^\d+\.\d+$/`; replaces `isApiVersion`, `compareApiVersions`, `lowerApiVersion` |
| `UnixSocketPath` | `unix-socket-path.ts` | `unixSocketPath(value: string, role: "Docker daemon socket" \| "Docker daemon proxy socket"): UnixSocketPath` (throws) | Absolute and at most 100 bytes (macOS limit 104 including terminator, with margin); move `MAX_SOCKET_PATH_LENGTH` here |
| `AgentPathKey` | `agent-path-key.ts` | `agentPathKeyFor(agentId: AgentId): AgentPathKey` | First 16 hex characters of SHA-256 of the agent ID (today's `shortAgentHash`, same output). JSDoc says why: agent IDs can be long or unsafe in file names; the key names the agent's proxy socket, its saved file, and its generated volume names, and keeps socket paths under the macOS limit. |

`AgentId` lives at `src/runtime-security/` because the agent is a context-wide term, not a Docker
one. The Paseo home stays `DirectoryPath` (existing type).

## Steps

- [x] **Step 1: Write failing tests.** In `test/runtime-security/agent-id.test.ts` and
  `test/runtime-security/docker-access/value-objects.test.ts`, one test per rule, named by the
  situation, e.g.:
  - "a container is identified only by its 64-character full ID" (accepts a 64-hex value; rejects a name, a 12-character short ID, upper-case hex, a non-string)
  - "a swarm-scoped network ID is a valid network ID"
  - "a container reference cannot carry a path separator"
  - "a volume name follows Docker's naming rule" (accepts `data`, `nono-paseo-0123456789abcdef-anon-1`; rejects `/etc`, `~/x`, `.hidden`, `a`)
  - "an API version newer than the reviewed version compares as newer"; "the older of two API versions is chosen"
  - "a Docker daemon proxy socket path longer than 100 bytes is refused with its role named"
  - "the agent path key is stable and file-name safe" (same input → same 16 lowercase hex chars; equals the previous `shortAgentHash` output for a fixed sample, so existing sockets, saved files, and generated volume names keep their names)
  - "an empty agent ID is refused"
  Run `pnpm test` — the new tests fail (modules missing).

- [x] **Step 2: Implement the modules** per the table and pattern above.

- [x] **Step 3: Adopt where it only touches signatures.** Replace `shortAgentHash` with
  `agentPathKeyFor`, and the old API-version helpers with the new ones, so the code compiles. Do not
  restructure other modules here.

- [x] **Step 4: Verify.** `pnpm run typecheck` and `pnpm test` exit 0.

- [x] **Step 5: Commit.**
  ```bash
  git add -A src test package.json
  git commit -m "feat: add value objects for Docker access identifiers"
  ```

## Rule for tasks 04–09

No exported function, interface member, or type in `docker-access/` may take or return a `string`
that represents an agent ID, container/network/exec ID, Docker object reference, volume name, API
version, or socket path. Plain strings remain for Docker JSON field names, HTTP methods, paths,
headers, and deny reasons.
