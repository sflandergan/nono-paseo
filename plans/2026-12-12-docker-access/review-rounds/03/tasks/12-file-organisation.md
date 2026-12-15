# 12 — File organisation

**Objective:** Every TypeScript file this PR adds or changes under `src/` meets the "File
organisation" section and the 40-line body rule of `docs/CODING_GUIDELINES.md`.

**Branch:** `feature/14-docker-access`.

**Findings:** F17.

**Dependencies:** tasks 01–11 (they create, split and rename many files; audit the result). No
behaviour change.

**Files:** the files `git diff --name-only 5b1d13a HEAD -- src` lists after task 11.

## Known breaks at review time (re-check after tasks 02–11; some will be gone)

- **No purpose header after the imports:** `index.server.ts`, `agent-id.ts`,
  `supported-provider.ts` (was `covered-provider.ts`; task 11 adds one), `agent-docker-objects-file.ts`,
  `agent-docker-objects.ts`, `agent-path-key.ts`, `docker-access.ts`, `docker-api-version.ts`,
  `docker-daemon-client.ts`, `docker-daemon-proxy.ts`, `docker-endpoint.ts`, `docker-object-id.ts`,
  `docker-object-reference.ts`, `unix-socket-path.ts`, `volume-name.ts`,
  `profile-application/apply-profile.ts`, `directory-path.ts`, `git-directory.ts`, `nono.ts`,
  `opencode-runtime-directory.ts`.
- **Section order** (exported types, then constants/tables, then exported functions with entry
  points first, then private helpers): `agent-docker-objects-file.ts:16` (constants before the
  exported interface), `docker-endpoint.ts:7` (constant before the exported type),
  `docker-api-version.ts:20` (private constant between exported functions),
  `docker-daemon-client.ts:104-117` (exported `collectBody`, `parseJsonOrNull` after private
  `requestJson`), `agent-docker-objects.ts:59` (private interface between exported types and the
  entry point), `profile-application/nono.ts:40-51`, `strict-json.ts:42-53`.
- **Bodies over 40 lines:** `resolveDockerObjectReferences` (`docker-object-resolution.ts:35`,
  44 lines) — extract one resolver per object kind; `agentContainerReference`
  (`docker-object-field-policies.ts:17`, 44 lines) — extract `review` and `forward` into named
  functions. Data tables (`host-config-fields.ts`, `network-mode-fields.ts`) are exempt.
- **Over about 250 lines:** `request-policy/docker-request-policy.ts` (317) — move
  `assertNoOverlappingRoutePolicies` and `methodsOverlap` to `docker-route-path.ts` or a
  `docker-route-policy-registry` check, and the forward-path building to its own function file if
  still over; `profile-application/nono.ts` (355) — split or record a concrete justification in
  the task report.

## Steps

- [ ] **Step 1:** List every changed file with: its header (present / added), whether its sections
  follow the order, its line count, and every function-like body over 40 lines.
- [ ] **Step 2:** Fix each break. A header states the file's purpose in one or two sentences. Do
  not narrate code or cite plan history.
- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0.
- [ ] **Step 4:** Paste the Step 1 list, with the correction or justification per item, into
  `tasks/15-full-gate.md` under "Changed-code audit".
- [ ] **Step 5: Commit.**
  ```bash
  git commit -m "refactor: give every changed module a purpose header and guideline order" \
    -m "The round 02 audit covered only the request policy; the rest of the Docker access and profile application changes missed headers, order and size limits."
  ```
