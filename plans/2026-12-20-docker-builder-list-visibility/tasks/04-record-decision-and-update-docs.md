# Task 04 — Record the decision and update docs

## Objective

Record the broadened Docker builder provisioning trigger as ADR 0006 extending ADR 0004, and
update the Docker access feature map and README lifecycle wording to match the implemented
behavior (including Task 03's recorded `docker buildx ls` finding).

## Files

- Create: `docs/adr/0006-provision-docker-builder-on-container-list.md`
- Modify: `docs/adr/index.md:10` (append row 0006 after row 0005)
- Modify: `docs/features/docker-access.md` (builder bullet lines 25-26, Main Packages entry
  lines 52-53, ADR 0004 bullet lines 61-67 area, provisioning bullet lines 70-74)
- Modify: `README.md:195-199`
- No change: `docs/contexts/runtime-security/CONTEXT.md` (glossary — no new terms),
  `docs/adr/0004-buildkit-through-per-agent-docker-builders.md` (text not rewritten)

## Dependencies

Tasks 01-03. In particular, read Task 03's recorded finding (integration commit message
body, per Task 03 Step 5) before writing Step 1: it selects between the two marked
sentences in the ADR and the two marked variants in Steps 3-4. If Task 03 executed its
Step 6 fallback (Outcome B), use every "(Outcome B)" variant; otherwise (Outcome A) use
the base text.

## Interfaces

- Consumes: the implemented trigger set from Task 01 (`container-inspect` naming the Docker
  builder; `container-list` regardless of query) and, in Outcome B, Task 03 Step 6.1
  (`exec-create` naming the Docker builder); the log-only list-failure contract and the
  reused message `nono-paseo: could not prepare the agent's Docker builder:`; the `Created`
  field addition from Task 02.
- Produces: ADR 0006 as the durable record that provisioning happens on first inspect **or**
  first container list (extending ADR 0004), the indexed ADR list entry, and feature-map /
  README wording that states the built behavior.

## Steps

- [ ] **Step 1: Create ADR 0006**

Run `date +%F` and use its output wherever `<DATE>` appears below (expected `2026-12-20` if
implemented the same day this plan was written).

Create `docs/adr/0006-provision-docker-builder-on-container-list.md` with exactly this
content (Outcome A shown; for Outcome B replace the one marked paragraph):

```markdown
# ADR 0006 — Provision the Docker builder on the first container list as well as the first inspect

Status: Accepted <DATE>.

## Context

Issue #41: an agent's first `docker ps -a` through its Docker daemon proxy showed no Docker
builder, which read as if the proxy hid it. Investigation showed the list does not hide it:
the container list returns the agent's own rows whole, and the Docker builder is recorded as
one of the agent's Agent Docker objects once it exists. The builder was provisioned lazily —
only a container inspect naming it, which buildx makes before connecting, created or started
it — so before that first inspect the container did not exist and a list legitimately showed
nothing. Agents reasonably check `docker ps`/`docker buildx ls` before their first build,
and a missing builder there undermines verifying the builder the same way as any other
container. Reduced rows for other containers also omitted `Created`, so `docker ps` rendered
their creation time as the Unix epoch ("57 years ago").

## Decision

The daemon proxy's provisioning step — after route matching, before the request is decided
or forwarded — provisions the agent's Docker builder on either of two triggers:

- a container inspect naming the Docker builder (unchanged; a provisioning failure answers
  the inspect with a 500 starting `nono-paseo: could not prepare the agent's Docker
  builder:`), or
- a container list (`GET /containers/json`), regardless of query parameters. A provisioning
  failure here is only logged with the same message; the listing is still decided and
  forwarded, with the Docker builder absent until a later provision succeeds. A read-only
  listing must not fail wholesale because builder preparation failed.

Provisioning itself is unchanged: the per-agent provisioner adopts the existing builder
container or creates it, records it as an Agent Docker object, and starts it if stopped, so
an idle-stopped builder restarts on a list exactly as on an inspect. No placeholder row is
synthesized: every list row originates from the daemon and the proxy only trims fields, so
the builder row matches what a following inspect sees. Reduced rows for other containers
gain `Created`; their other fields stay reduced and the agent's own rows stay whole.

<BUILDX_SENTENCE>

This extends ADR 0004 (provisioning on first inspect); ADR 0004's text is not rewritten.

## Consequences

- An agent's first `docker ps`/`docker ps -a` creates and starts its Docker builder (and may
  wait for that creation/start), so the builder is verifiable before the first build. The
  builder then idles out after the existing idle timeout and restarts on the next list or
  inspect.
- Builders of agents that never list containers or build are unaffected. No state migration:
  the per-agent Agent Docker objects file format is unchanged.
- Reduced listing rows disclose other containers' creation timestamps. Their `Status`
  already discloses relative age and `Names`/`Image`/`Ports` are already visible, so this
  adds no new category of information.
- Rollback is reverting the relay list trigger and the `Created` field. Builders already
  created are ordinary Agent Docker objects and are removed on archive as today.
```

`<BUILDX_SENTENCE>` (Outcome A — inspect covers buildx ls):

```markdown
`docker buildx ls` on a fresh agent reaches the Docker builder by inspecting it by name —
the same traversal `docker buildx build` makes — so the existing inspect trigger covers it.
This is proven by the Docker integration scenario, which runs `docker buildx ls` as a fresh
agent's first Docker operation and finds the builder provisioned; no exec-create trigger
was needed.
```

`<BUILDX_SENTENCE>` (Outcome B — fallback was required; replace the paragraph above with):

```markdown
`docker buildx ls` on a fresh agent reaches the Docker builder only by creating an exec in
it by name, so provisioning also triggers on an exec-create naming the Docker builder, with
the same 500-on-failure reply as the inspect. This is proven by the Docker integration
scenario, which runs `docker buildx ls` as a fresh agent's first Docker operation and finds
the builder provisioned.
```

- [ ] **Step 2: Index ADR 0006**

In `docs/adr/index.md`, after the 0005 row (line 10), append:

```markdown
| 0006 | Provision the Docker builder on the first container list as well as the first inspect | Accepted | [0006-provision-docker-builder-on-container-list.md](0006-provision-docker-builder-on-container-list.md) |
```

- [ ] **Step 3: Update the Docker access feature map**

In `docs/features/docker-access.md`:

1. Builder bullet: replace lines 25-26:

```markdown
  BuildKit (`/grpc`, `/session`) stays refused. The Docker builder is created and started when
  buildx inspects it, stopped after 15 minutes without an exec connection, and removed on archive.
```

with (Outcome A):

```markdown
  BuildKit (`/grpc`, `/session`) stays refused. The Docker builder is created and started when
  buildx inspects it or when the agent lists containers, stopped after 15 minutes without an
  exec connection, and removed on archive.
```

Outcome B variant of the replacement:

```markdown
  BuildKit (`/grpc`, `/session`) stays refused. The Docker builder is created and started when
  buildx inspects it, when the agent lists containers, or when buildx creates an exec in it by
  name, stopped after 15 minutes without an exec connection, and removed on archive.
```

2. Main Packages entry: replace lines 52-53:

```markdown
- `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-inspect.ts` —
  the proxy step that provisions the Docker builder when buildx inspects it.
```

with (Outcome A):

```markdown
- `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts` —
  the proxy step that provisions the Docker builder when buildx inspects it or the agent lists
  containers.
```

Outcome B variant: end the description with "…when buildx inspects it, when the agent lists
containers, or when buildx creates an exec in it by name." (same file path).

3. ADR bullets: after the ADR 0004 bullet (ends line 67, "There is no per-project enablement
switch (#19)."), insert:

```markdown
- [ADR 0006](../adr/0006-provision-docker-builder-on-container-list.md) — provision the Docker
  builder on the first container list as well as the first inspect, so `docker ps` shows it (and
  reduced listing rows carry `Created`).
```

4. Provisioning bullet: replace lines 70-74:

```markdown
- Provisioning happens on the container inspect that buildx always makes before it connects; a
  failure answers that inspect with a 500 starting
  `nono-paseo: could not prepare the agent's Docker builder:` (visible on a direct inspect and in
  the plugin log), while buildx itself retries the failed inspect and then fails with a deadline
  error.
```

with (Outcome A):

```markdown
- Provisioning happens on the container inspect that buildx always makes before it connects and
  on a container list (`docker ps`): a failure on the inspect answers it with a 500 starting
  `nono-paseo: could not prepare the agent's Docker builder:` (visible on a direct inspect and in
  the plugin log), while buildx itself retries the failed inspect and then fails with a deadline
  error; a failure on a list is only logged with the same message, and the list still shows the
  daemon's containers without the Docker builder until a later provision succeeds.
```

Outcome B variant of the replacement:

```markdown
- Provisioning happens on the container inspect that buildx always makes before it connects, on
  a container list (`docker ps`), and on an exec-create naming the Docker builder (`docker
  buildx ls` reaches it only that way): a failure on the inspect or exec-create answers it with
  a 500 starting `nono-paseo: could not prepare the agent's Docker builder:` (visible on a direct
  inspect and in the plugin log), while buildx itself retries the failed inspect and then fails
  with a deadline error; a failure on a list is only logged with the same message, and the list
  still shows the daemon's containers without the Docker builder until a later provision
  succeeds.
```

- [ ] **Step 4: Update the README lifecycle wording**

In `README.md`, replace lines 195-199:

```markdown
Each agent's Docker builder is a rootless `moby/buildkit` container (pinned by digest, started with
`seccomp=unconfined` and `apparmor=unconfined` and nothing else widened) that the plugin creates on
the agent's first build,
stops after 15 minutes without a build, and removes when the agent is archived. It is one of the
```

with (Outcome A):

```markdown
Each agent's Docker builder is a rootless `moby/buildkit` container (pinned by digest, started with
`seccomp=unconfined` and `apparmor=unconfined` and nothing else widened) that the plugin creates when
the agent first builds, lists containers, or buildx inspects it,
stops after 15 minutes without a build, and removes when the agent is archived. It is one of the
```

Outcome B variant: "creates when the agent first builds, lists containers, or buildx connects to
it," instead of "creates when the agent first builds, lists containers, or buildx inspects it,".

Do not touch the "reduced listing rows" sentence at line 204 ("other containers appear as reduced
listing rows") — it remains accurate.

- [ ] **Step 5: Verify no stale references remain**

Run: `grep -rn "provision-docker-builder-on-inspect" src docs README.md test`
Expected: no matches (exit code 1). The retired module name must not survive in code, the
feature map, or the README; ADR 0006 deliberately does not name files.

Run: `grep -rn "provisionDockerBuilderOnInspect" src test`
Expected (Outcome A): only `provisionDockerBuilderOnInspectOrList` occurrences in
`provision-docker-builder-on-request.ts` and `http-request-relay.ts`. Expected (Outcome B):
only `provisionDockerBuilderOnInspectListOrExecCreate` occurrences in those two files.

Run: `git diff --stat` and `git status --short`
Expected: exactly the four documentation paths of this task are modified/created
(`docs/adr/0006-provision-docker-builder-on-container-list.md`, `docs/adr/index.md`,
`docs/features/docker-access.md`, `README.md`). In particular, confirm no diff in
`docs/adr/0004-buildkit-through-per-agent-docker-builders.md` and
`docs/contexts/runtime-security/CONTEXT.md`.

Documentation-only changes need no application checks (`docs/TESTING.md`); the full gate
already ran in Task 03 against the final code.

- [ ] **Step 6: Commit**

```bash
git add docs/adr/0006-provision-docker-builder-on-container-list.md docs/adr/index.md docs/features/docker-access.md README.md
git commit -m "docs: record Docker builder provisioning on container lists (ADR 0006)"
```

## Acceptance checks

- ADR 0006 exists, is indexed, extends ADR 0004 without modifying it, and its `docker buildx ls`
  paragraph matches Task 03's recorded finding exactly (Outcome A or B sentence, not both).
- `docs/features/docker-access.md` names the new module, states both (or all three, Outcome B)
  provisioning triggers in the builder bullet and the provisioning decision bullet with the
  log-only list-failure semantics, and links ADR 0006.
- README states the builder is created on first build/list (and buildx inspect/connect)
  rather than only on first build.
- No reference to `provision-docker-builder-on-inspect` remains anywhere it would mislead.
