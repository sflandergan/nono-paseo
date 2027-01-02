# Task 02: Name the official OpenCode pack in the integration scenario

**Objective:** The missing-pack scenario says "official OpenCode pack" in its comment, messages,
and helper names, without changing what it does.

**Depends on:** None

**Files:**
- Modify: `test/integration/scenarios/missing-nono-pack.ts` — owns the missing-pack scenario

**Declarations:**

```ts
// renamed from removeOfficialPack
async function removeOfficialOpenCodePack(environment: Environment): Promise<void>;

// renamed from pullOfficialPack
async function pullOfficialOpenCodePack(
  container: StartedTestContainer,
  version: string,
): Promise<void>;
```

**Flow:**

```text
scenarioMissingNonoPack(t, environment, agent)
├─► removeOfficialOpenCodePack(environment) → void (modified)
│   └─▷ [container] nono remove nolabs-ai/opencode → exit code
└─► pullOfficialOpenCodePack(container, packVersion) → void (modified)
    └─▷ [container] nono pull nolabs-ai/opencode@<packVersion> --force → exit code
```

1. `scenarioMissingNonoPack`: calls the renamed helpers; its JSDoc says "Removes the official
   OpenCode pack".
2. Replace "official pack" with "official OpenCode pack" in the removal failure message, the
   `withTimeout` label of the refused creation, and the manual pull failure message.

**Test scenarios:**
- a missing official OpenCode pack refuses the opening until the user pulls it (existing,
  unchanged behavior)

**Constraints:**
- Keep the commands, assertions, markers, step order, and file name unchanged.

**Verify:** `pnpm run typecheck && pnpm run format:check && pnpm build && pnpm test:integration` —
all pass; `grep -nE 'official pack|OfficialPack' test/integration/scenarios/missing-nono-pack.ts`
returns no matches

**Commit:** `test: name the official OpenCode pack in the missing-pack scenario (#75)`
