# Keep labels on other containers in the container list Implementation Plan

**Goal:** Other containers' rows in `GET /containers/json` through the Docker daemon proxy carry the
labels the daemon sent, so testcontainers no longer crashes (#63).

**Approach:** Add `Labels` to the fields the `container-list` route policy keeps on other containers'
rows. Prove it in the route policy and proxy tests, and note it in ADR 0006.

**File tree:**

```text
src/runtime-security/docker-access/request-policy/route-policies/
└─ container-operation-route-policies.ts (modified)

test/runtime-security/docker-access/
├─ fake-docker-daemon.ts (modified)
├─ docker-daemon-proxy/
│  └─ http-request-relay.test.ts (modified)
└─ request-policy/
   └─ container-operation-route-policies.test.ts (modified)

docs/adr/
└─ 0006-provision-docker-builder-on-container-list.md (modified)
```

No call flow: no call path changes.

**Domain model:**

| Glossary term | Implemented by |
|---|---|
| Docker route policy | The `container-list` policy in `container-operation-route-policies.ts`; its reply keeps one more field on other containers' rows. |
| Agent Docker object | Unchanged: `isAgentContainer` decides which rows are returned whole. |

Value objects introduced or reused: none.

**Decisions beyond the spec:**

- `Labels` goes last in the visible field list, so the existing fields keep their order.
- The two tests that name or check the visible fields are renamed to say what the agent sees, because
  `docs/TESTING.md` rules out internal labels in test names.

**Global constraints:**

- Work on branch `fix/63-own-container-list` and its existing PR #70.
- The container list request, the agent's own rows, and every other route stay unchanged.
- TDD (`docs/TESTING.md`).

**Docs used:** `spec.md`, `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`,
`docs/contexts/runtime-security/CONTEXT.md`,
`docs/adr/0006-provision-docker-builder-on-container-list.md`.

**Verification baseline:** in order — `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`,
`pnpm build`, `pnpm test:integration`. Report an unavailable command or Docker as failed with the
exact command and exit code (`docs/TESTING.md`).

**Tasks:**

| | Task | Objective | File |
|---|---|---|---|
| [x] | 01 Keep labels on other containers | Other containers' rows in the container list carry their labels | [tasks/01-keep-labels-on-other-containers.md](tasks/01-keep-labels-on-other-containers.md) |
