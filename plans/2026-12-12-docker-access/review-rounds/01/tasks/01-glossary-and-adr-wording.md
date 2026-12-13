# 01 — Commit glossary and ADR wording

**Objective:** The Runtime Security glossary and ADR 0003 carry the Docker access terms agreed in review, as one documentation commit.

**Branch:** `feature/14-docker-access`. Documentation-only; no application checks (per `docs/TESTING.md`).

**Findings:** F1; feedback U1a, T-CONTEXT:62.

**Files:**
- Modify (already edited in the working tree during review): `docs/contexts/runtime-security/CONTEXT.md`
- Modify (already edited in the working tree during review): `docs/adr/0003-docker-access-through-filtering-proxy.md`

**Dependencies:** none.

## Steps

- [x] **Step 1: Confirm the working-tree edits.** Run `git diff -- docs/contexts/runtime-security/CONTEXT.md docs/adr/0003-docker-access-through-filtering-proxy.md`.
  Expected glossary state after "Docker access":
  - `**Docker daemon proxy**` (Avoid: Docker proxy, socket proxy, Docker gateway)
  - `**Agent Docker object**`: container, network, or volume created through an agent's Docker
    daemon proxy, belonging to that agent across openings until it is archived; an exec instance
    belongs to whoever owns its container; the host-side set of an agent's Docker objects, never
    labels, decides what the agent may reach. (Avoid: Owned object, agent Docker resource, Docker
    ownership, labelled container)
  - `**Docker request policy**`, `**Docker policy decision**` (allow / deny with a reason),
    `**Docker object reference**`, `**Docker object ID**`, `**Default Docker bridge network**`,
    `**Reviewed Docker API version**`, then the unchanged `**Host bind mount**`.
  - No `**Owned object**` entry remains.
  ADR 0003 says "Docker daemon proxy" in its Decision and "agent Docker objects" instead of
  "owned objects". If any of this is missing, stop and report; do not invent wording.

- [x] **Step 2: Check line width.** Every changed line is at most 100 characters:
  `awk 'length > 100 {print FILENAME": "FNR}' docs/contexts/runtime-security/CONTEXT.md docs/adr/0003-docker-access-through-filtering-proxy.md` prints nothing.

- [x] **Step 3: Commit.**
  ```bash
  git add docs/contexts/runtime-security/CONTEXT.md docs/adr/0003-docker-access-through-filtering-proxy.md
  git commit -m "docs: settle the Docker access domain language"
  ```
