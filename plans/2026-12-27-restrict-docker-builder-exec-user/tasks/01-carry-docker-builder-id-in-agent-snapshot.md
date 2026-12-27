# Task 01: Carry the Docker builder ID in the agent snapshot

**Objective:** A snapshot of an agent's Docker objects reports the ID of the container recorded as its Docker builder, or `null` when none is recorded.

**Depends on:** None

**Files:**
- Modify: `src/runtime-security/docker-access/agent-docker-objects.ts` — adds the Docker builder field to `AgentDockerObjectsSnapshot` and populates it from the tracked objects
- Modify: `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts` — adds the optional builder field to the fixture snapshot so its `AgentDockerObjectsSnapshot` stays complete
- Test: `test/runtime-security/docker-access/agent-docker-objects.test.ts`

**Declarations:**

```ts
// src/runtime-security/docker-access/agent-docker-objects.ts
export interface AgentDockerObjectsSnapshot {
  readonly agentId: AgentId;
  readonly containers: ReadonlySet<ContainerId>;
  readonly networks: ReadonlySet<NetworkId>;
  readonly volumes: ReadonlySet<VolumeName>;
  readonly mountPermission: MountPermission;
  /** The container recorded as the agent's Docker builder, or `null`. */
  readonly dockerBuilder: ContainerId | null;
}

// private, in src/runtime-security/docker-access/agent-docker-objects.ts
function snapshotObjects(objects: MutableObjects): AgentDockerObjectsSnapshot;

// test/runtime-security/docker-access/request-policy/request-policy-test-support.ts
export interface SnapshotOptions {
  readonly agentId?: AgentId;
  readonly containers?: readonly ContainerId[];
  readonly networks?: readonly NetworkId[];
  readonly volumes?: readonly VolumeName[];
  readonly mountPermission?: MountPermission;
  readonly dockerBuilder?: ContainerId | null;
}
```

**Flow:**

```text
Docker daemon proxy judges a Docker request for an agent
└─► AgentDockerObjects.snapshot() → AgentDockerObjectsSnapshot
    └─► snapshotObjects(objects) → AgentDockerObjectsSnapshot (modified)
```

1. `snapshotObjects`: copies `objects.dockerBuilder` into the snapshot's `dockerBuilder`, so the snapshot carries the builder ID at the moment it is taken.
2. `snapshotObjects`: reports `null` when the agent has no recorded Docker builder; the existing state handling already clears the record when its container is removed or is not among the saved containers, so no new state logic is added.
3. `snapshot` fixture in `request-policy-test-support.ts`: sets `dockerBuilder` from `options.dockerBuilder ?? null`, leaving existing fixtures with no Docker builder.

**Test scenarios:**

`test/runtime-security/docker-access/agent-docker-objects.test.ts`:
- a snapshot reports the recorded Docker builder container ID
- a snapshot reports no Docker builder when the agent has none recorded

**Constraints:**
- The snapshot field is in memory only; no persisted-state format, save, or load change.
- Keep the existing invariant that the recorded Docker builder is one of the agent's `containers` or `null`.
- Follow the file organisation and 40-line body rules in `docs/CODING_GUIDELINES.md`.

**Verify:** `pnpm run typecheck` and `node --experimental-import-text --test test/runtime-security/docker-access/agent-docker-objects.test.ts` — all scenarios pass

**Commit:** `refactor: carry the Docker builder ID in the agent snapshot`
