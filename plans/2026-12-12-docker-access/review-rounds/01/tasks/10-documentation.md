# 10 — Documentation feedback and term renames

**Objective:** README, architecture, testing, and feature docs use the agreed glossary terms, describe the restructured module, and apply every documentation comment from PR #22.

**Branch:** `feature/14-docker-access`. Documentation-only; no application checks (per `docs/TESTING.md`).

**Findings:** F8 (and the term renames from F1); feedback T-features:3/35, T-ARCH:16/42/51, T-TESTING:38/52.

**Files:**
- Modify: `README.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/features/docker-access.md`

**Dependencies:** tasks 01–09 (describe the shipped structure and behaviour).

## Steps

- [x] **Step 1: Term renames everywhere in these four files.**
  - "Docker proxy" → "Docker daemon proxy".
  - "agent Docker resource(s)", "records", "owned objects" → "agent Docker objects" / "the agent's
    Docker objects" (the per-agent file may be called "the file that keeps an agent's Docker
    objects"; never "record" or "store").
  - "execs" in ownership statements → state that an exec instance belongs to whoever owns its
    container (README section on agent Docker objects, currently around line 130).
  - "strict request policy" → "Docker request policy".
  - `container-access` paths → `docker-access`.
  `grep -rniE "Docker proxy\b|agent Docker resource|owned object|container-access|checked.JSON" README.md docs/ARCHITECTURE.md docs/TESTING.md docs/features/docker-access.md` prints nothing
  (the phrase "Docker daemon proxy" does not match `Docker proxy\b`).

- [x] **Step 2: `docs/features/docker-access.md`.**
  - Line 3 (T-features:3): apply the operator's suggestion verbatim — "Docker access lets a covered
    agent use the host Docker daemon (the `docker` CLI and" — i.e. drop "OpenCode".
  - Remove both issue-#21 references (lines ~16 and ~35, T-features:35); describe the Linux gap in
    one sentence without an issue number, pointing to ADR 0003 for details.
  - Rewrite the module list (lines ~22–28) to the new layout: `docker-access.ts` (lifecycle),
    `docker-daemon-proxy.ts`, `docker-daemon-client.ts`, `docker-endpoint.ts`,
    `docker-request-policy.ts` with `policy/` per Docker object kind, `agent-docker-objects.ts` and
    its file module, the value-object modules, `strict-json.ts`.

- [x] **Step 3: `docs/ARCHITECTURE.md`.**
  - T-ARCH:16: delete the separate "nono-paseo (Docker access)" ownership row; extend the existing
    `nono-paseo` row's responsibilities with "the per-agent Docker daemon proxy and its Docker
    request policy, and the agent Docker objects across open and archive".
  - T-ARCH:42: remove "and is tracked in issue #21"; keep the pointer to ADR 0003.
  - T-ARCH:51: delete the paragraph sentence(s) stating where Docker access source and tests live
    (lines ~50–52: "Docker access lives beside profile application … `test/runtime-security/container-access/`.").
  - Hook boundary paragraph: the entrypoint composes Docker access and profile application on
    `agent.open.before` (Docker access supplies the proxy socket, profile application builds the
    launch).

- [x] **Step 4: `docs/TESTING.md`.**
  - T-TESTING:38: remove the whole "Manual macOS Docker check" section (these are agent docs, not
    human runbooks).
  - T-TESTING:52: the "refused by design" remark goes with that section.
  - "Where tests live": `test/runtime-security/container-access/` → `test/runtime-security/docker-access/`,
    and add `test/runtime-security/` for context-wide value objects.

- [x] **Step 5: README.** Keep the single issue-#21 link in README only if the operator's rule
  "reference a tracked issue once" is satisfied by ADR 0003 alone — it is: remove the README link
  (`README.md` ~line 144) and keep the plain-language limitation. Apply step 1's renames.

- [x] **Step 6: Check.** Line width ≤ 100 in changed lines; `grep -rn "#21" README.md docs | grep -v docs/adr/` prints nothing.

- [x] **Step 7: Commit.**
  ```bash
  git add README.md docs/ARCHITECTURE.md docs/TESTING.md docs/features/docker-access.md
  git commit -m "docs: align Docker access docs with the agreed domain language"
  ```
