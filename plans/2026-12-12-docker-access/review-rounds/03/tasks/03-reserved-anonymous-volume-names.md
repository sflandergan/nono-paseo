# 03 — Reserved anonymous volume names

**Objective:** No agent can create a volume under the names the proxy generates for anonymous
volumes, and the counter behind those names is saved as soon as a name is reserved.

**Branch:** `feature/14-docker-access`.

**Findings:** F2, O3.

**Dependencies:** task 01.

**Files (modify):**
- `src/runtime-security/docker-access/volume-name.ts`
- `src/runtime-security/docker-access/agent-docker-objects.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/volume-route-policies.ts`
- `test/runtime-security/docker-access/value-objects.test.ts`
- `test/runtime-security/docker-access/agent-docker-objects.test.ts`
- `test/runtime-security/docker-access/request-policy/volume-route-policies.test.ts`

## The defects

**F2.** The proxy names an agent's anonymous volumes `nono-paseo-<agent path key>-anon-<n>`
(`agent-docker-objects.ts`, `reserveName`), where the key is the first 16 hex digits of the
SHA-256 of the agent ID (`agent-path-key.ts`). The name is predictable, and the proxy never asks
the daemon whether it exists. Volume create (`volume-route-policies.ts`, `unusedVolumeName`)
refuses only names that already exist. So agent B can create
`nono-paseo-<key of A>-anon-1` first; A's next anonymous volume then mounts B's volume, and B
reads A's data. This needs A's agent ID; whether a sandboxed agent can learn it is unverified.

**O3.** `reserveName` raises `anonymousVolumeCount` in memory only; it is saved with the next
object change. After a restart between a reservation and the next save, the same name is
generated again.

## Design

- `volume-name.ts` owns the prefix: export `GENERATED_VOLUME_NAME_PREFIX = "nono-paseo-"` and
  `isGeneratedVolumeName(name: VolumeName): boolean`, with a doc comment: "Docker access names an
  agent's anonymous volumes with this prefix; no agent may create a volume under it, so a
  generated name can never already belong to someone else."
- `reserveName` builds its name from `GENERATED_VOLUME_NAME_PREFIX` (same resulting string).
- `unusedVolumeName.review`: after the name parses, a generated name is denied — forbidden,
  reason `volume name "<name>" uses the reserved prefix "nono-paseo-"` — before the existence
  check. An absent `Name` stays allowed (the daemon generates a random one).
- `reserveAnonymousVolumeName()` keeps its synchronous signature and returns the name; it also
  queues a save of the full state through the same `save` function every change uses (the save
  queue never rejects).

## Steps

- [ ] **Step 1: Failing tests.**
  - `value-objects.test.ts`: "a generated volume name is recognised by its reserved prefix" —
    `nono-paseo-0123456789abcdef-anon-1` true, `project-data` false.
  - `volume-route-policies.test.ts`: "[volume-create] a name with the reserved generated prefix is
    refused" — body `{"Name":"nono-paseo-0123456789abcdef-anon-1"}`, daemon reports the volume
    absent → deny, status `forbidden`, the exact reason above, nothing forwarded.
    "[volume-create] an ordinary unused name is still allowed" — asserts the forwarded path,
    query, and body (with the owner label).
  - `agent-docker-objects.test.ts`: "a reserved anonymous volume name is saved before the next
    change" — reserve one name with a recording `save`; the recorded state has
    `anonymousVolumeCount: 1`; a second instance created from that state reserves `-anon-2`.
  Run `pnpm test`; the new tests fail.

- [ ] **Step 2: Implement** the design.

- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0.

- [ ] **Step 4: Commit.**
  ```bash
  git add src/runtime-security/docker-access test/runtime-security/docker-access
  git commit -m "fix: reserve generated volume names for anonymous volumes" \
    -m "Generated anonymous volume names are predictable, so another agent could create one first and have the victim's next anonymous volume mount it. Volume create now refuses the reserved prefix, and each reservation is saved at once so a restart cannot reuse a name."
  ```
