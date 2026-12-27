# Task 03: Rename image copy removal

**Objective:** `deleteImageCopiesExcluding` names the action the command performs instead of `keepOnlyImageCopies`.

**Depends on:** Task 01 (`docker-image-mirror.ts` edits)

**Files:**
- Modify: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts` — rename the exported command builder and its doc comment
- Modify: `src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts` — update the import and call site

**Declarations:**

```ts
/** Runs the remove-copies script: it deletes every image copy except those of these images. */
export function deleteImageCopiesExcluding(ids: readonly DockerImageId[]): DockerBuilderCommand;
```

**Flow:**

```text
DockerImageMirror.ensureReady
└─► removeOutdatedCopies
    └─► deleteImageCopiesExcluding(sorted) (modified)
        └─► runInDockerBuilder(..., signal) ─▷ [Docker builder]
```

1. `docker-image-mirror-scripts.ts`: rename `keepOnlyImageCopies` to `deleteImageCopiesExcluding`; its body and arguments stay unchanged.
2. `docker-image-mirror.ts`: update the import and the call in `removeOutdatedCopies` to the new name; no behavior change.

**Test scenarios:** None. The existing mirror removal tests cover the behavior.

**Constraints:**
- Rename only; the shell script `remove-copies.sh`, its arguments, and its `removed` result stay unchanged.
- Do not change the `keptCopies` cache or removal decision.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `refactor: name image copy removal after its action (#52)`
