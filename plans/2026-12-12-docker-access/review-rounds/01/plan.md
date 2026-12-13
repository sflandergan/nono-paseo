# Review round 01 — Domain language and structure for Docker access

## Review context

- **Reviewed:** PR #22 (`feature/14-docker-access`), `origin/main` 5b1d13a … HEAD 2089a22, clean tree.
- **Trigger:** operator remark U1: "The naming and structure is very weak according to DDD rules …
  it needs a major overhaul" (U1a naming, U1b structure, U1c overhaul), plus 49 unresolved inline
  PR threads.
- **Scope of this round:** restructure and rename `src/runtime-security/container-access/` against
  the glossary agreed in review, introduce value objects for every identifier, adopt
  `lossless-json`, authorise exec instances through their container, and apply the documentation
  feedback. Behaviour is unchanged except where a task says otherwise (task 05).

## Agreed domain language

The glossary in `docs/contexts/runtime-security/CONTEXT.md` was updated during review (task 01
commits it). Code names follow it exactly:

| Glossary term | Code name |
|---|---|
| Docker access | module `src/runtime-security/docker-access/`, `createDockerAccess` |
| Docker daemon proxy | `docker-daemon-proxy.ts`, `startDockerDaemonProxy`, `DockerDaemonProxy` |
| Agent Docker object; "an agent's Docker objects" | `AgentDockerObjects` (`has`/`add`/`remove`) |
| Docker request policy | `docker-request-policy.ts`, `judgeDockerRequest` |
| Docker policy decision (allow / deny) | `DockerPolicyDecision`, `allow(...)`, `deny(...)` |
| Docker object reference | `ContainerReference`, `NetworkReference` |
| Docker object ID | `ContainerId`, `NetworkId` (and `ExecId`) |
| Default Docker bridge network | `DEFAULT_DOCKER_BRIDGE_NETWORK` in `policy/networks.ts` |
| Reviewed Docker API version | `REVIEWED_DOCKER_API_VERSION: DockerApiVersion` |

Forbidden in new code and docs: owned object, agent Docker resource(s), resource store, record (for
the agent's Docker objects), Docker ownership, decision/verdict without the Docker policy qualifier,
shared network, checked JSON, container access.

## Approved findings

| ID | Finding | Feedback |
|---|---|---|
| F1 | Glossary not updated; three names for one concept; module named `container-access` | U1a, T-CONTEXT:62, T-plan01:408 |
| F2 | Policy split by mechanism, not by Docker object kind | U1b, T-create-rules:1, T-general-rules:1, T-field-rules:1, T-decisions:1 |
| F3 | Grab-bag modules and vague names (`decisions.ts`, `Handling`, `Exchange`, `pending`, `RecordWarning`, `settle`, `pathContainerProblem`, `checked-json`) | U1a, T-decisions:23/29, T-create-rules:333, T-container-access:48/98, T-agent-docker-resources:81/87 |
| F4 | Primitive obsession: every identifier is a `string`; name→ID fallbacks compile | U1a, T-agent-docker-resources:29/80/106, T-container-access:45 |
| F5 | Domain constants duplicated (network names ×5, container-mode prefix ×2, `describeError` ×2, `OPENCODE_PROVIDER` ×2) | U1b |
| F6 | Docker access owns the open hook and calls profile application; lifecycle module mixes concerns; state carries `warn` | U1b, T-container-access:44/88 |
| F7 | "Pure" policy advances the anonymous-volume counter | — |
| F8 | Documentation feedback | T-features:3/35, T-ARCH:16/42/51, T-TESTING:38/52 |
| F9 | `createAgentDockerResources` is 54 lines with no decomposition review | — |

Operator decisions taken in review: keep the per-agent JSON file (no SQLite); replace the
hand-written parser with `lossless-json`; keep the in-process proxy (no Sockguard, ADR 0003 stands);
exec instances are authorised through their container; TCP `DOCKER_HOST` and bind mounts within
nono grants are follow-up issues.

## Fix strategy

Rename the module first so every later task edits final paths. Introduce value objects next, so
every restructured module is written against them once. Then rebuild the domain core (agent Docker
objects, exec authorisation, strict JSON, the policy per object kind), then the infrastructure
around it (daemon client and proxy), then the lifecycle and entrypoint, and finish with the
documentation. Existing tests move with their code and keep their assertions; only task 05 changes
behaviour and adds tests for it.

Strings stay strings only for protocol text: Docker JSON field names, HTTP methods/paths/headers,
and deny reasons. Every identifier, version, and socket path crossing a module boundary is a value
object created by a validating constructor at the boundary that owns the input (HTTP request
parsing, daemon answers, the agent's saved file, the Paseo hook payload, the environment).

## Verification baseline

Per `docs/TESTING.md`: `pnpm run typecheck`, `pnpm test`, `pnpm build`, `pnpm test:integration`.
Each code task runs `pnpm run typecheck` and `pnpm test`; task 09 runs the full gate. Tasks 01 and
10 are documentation-only.

## Tasks

| # | Task | Objective | Primary files | Verification | Link |
|---|---|---|---|---|---|
| 01 | Commit glossary and ADR wording | The agreed Runtime Security terms are the committed authority | `docs/contexts/runtime-security/CONTEXT.md`, `docs/adr/0003-…md` | none (docs) | [tasks/01-glossary-and-adr-wording.md](tasks/01-glossary-and-adr-wording.md) |
| 02 | Rename the module to Docker access | Source and tests live under `docker-access/` | `src/runtime-security/docker-access/**`, `test/runtime-security/docker-access/**` | typecheck, test | [tasks/02-rename-module-to-docker-access.md](tasks/02-rename-module-to-docker-access.md) |
| 03 | Docker access value objects | Every identifier, API version, and socket path is a validated value object | `agent-id.ts`, `docker-access/{docker-object-id,docker-object-reference,volume-name,docker-api-version,unix-socket-path,agent-path-key}.ts` | typecheck, test | [tasks/03-value-objects.md](tasks/03-value-objects.md) |
| 04 | Agent Docker objects | The agent's Docker objects are a typed aggregate with separate file persistence | `agent-docker-objects.ts`, `agent-docker-objects-file.ts` | typecheck, test | [tasks/04-agent-docker-objects.md](tasks/04-agent-docker-objects.md) |
| 05 | Authorise exec instances through their container | Exec requests are allowed only when the daemon says the exec runs in one of the agent's containers | `policy/exec-instances.ts`, `docker-object-resolution.ts` | typecheck, test | [tasks/05-exec-through-container.md](tasks/05-exec-through-container.md) |
| 06 | Strict JSON via lossless-json | Request bodies are parsed by `lossless-json` with duplicate-key, depth, and redaction guarantees kept | `strict-json.ts`, `package.json` | typecheck, test | [tasks/06-strict-json-lossless-json.md](tasks/06-strict-json-lossless-json.md) |
| 07 | Docker request policy per object kind | One policy module per Docker object kind; pure; decisions are allow/deny | `docker-request-policy.ts`, `docker-policy-decision.ts`, `allowed-fields.ts`, `policy/*.ts` | typecheck, test | [tasks/07-policy-per-object-kind.md](tasks/07-policy-per-object-kind.md) |
| 08 | Docker daemon proxy and daemon client | The proxy only mediates; one daemon client; response handling lives with object kinds | `docker-daemon-proxy.ts`, `docker-daemon-client.ts`, `docker-endpoint.ts` | typecheck, test | [tasks/08-daemon-proxy-and-client.md](tasks/08-daemon-proxy-and-client.md) |
| 09 | Docker access lifecycle and entrypoint composition | The entrypoint composes Docker access and profile application; lifecycle uses a logger port | `docker-access.ts`, `index.server.ts`, `apply-profile.ts` | full gate | [tasks/09-lifecycle-and-entrypoint.md](tasks/09-lifecycle-and-entrypoint.md) |
| 10 | Documentation feedback and term renames | Docs follow the glossary and the operator's documentation comments | `README.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/features/docker-access.md` | none (docs) | [tasks/10-documentation.md](tasks/10-documentation.md) |

Task 02 splits out the module rename from the approved lifecycle item so later tasks edit final
paths; task 09 covers the rest of that item.

## Finding and feedback mapping

| Item | Resolution |
|---|---|
| F1, U1a, T-CONTEXT:62, T-plan01:408 | Tasks 01, 02, and the naming table above, applied in 03–10 |
| F2, U1b, T-create-rules:1, T-general-rules:1, T-field-rules:1, T-decisions:1 | Task 07 (policy), task 08 (response handling with object kinds) |
| F3, T-decisions:23/29, T-create-rules:333, T-container-access:48/98, T-agent-docker-resources:81/87 | Tasks 04, 07, 08, 09 |
| F4, T-agent-docker-resources:29/80/106, T-container-access:45 | Task 03, applied by 04–09 |
| F5 | Task 07 (network and container-mode rules), task 08 (`describeError`), task 09 (`OPENCODE_PROVIDER`) |
| F6, T-container-access:44/88 | Task 09 |
| F7 | Task 07 (policy proposes volume names) and task 04 (`reserveAnonymousVolumeName`) |
| F8, T-features:3/35, T-ARCH:16/42/51, T-TESTING:38/52 | Task 10 |
| F9 | Task 04 |
| T-checked-json:1/34 | Task 06 (operator chose `lossless-json`) |
| T-agent-docker-resources:164 (SQLite) | Not changed: operator kept the per-agent JSON file; task 04 hides it behind `agent-docker-objects-file.ts` |
| T-plan05:355/383 (proxy intent, piping) | Task 08 documents the forward and upgrade paths |
| T-plan01:26/27 (full ID only) | Already implemented; task 03 makes it a type guarantee |
| T-plan03:33 (`decideContainerCreate`) | Already applied; superseded by task 07 names |
| T-plan02:109/158 (invalid JSON not login-specific) | Already fixed (generic "malformed JSON request body") |
| T-plan02:13 (pinned API version naming) | Glossary "Reviewed Docker API version"; task 03 |
| T-plan01:476, T-plan02:717 (hash) | Task 03 `AgentPathKey` names its purpose |
| T-plan01:16/29/36 ("purpose?") | Intentionally unresolved: anchors are outdated and the original lines cannot be located; operator to re-raise if still relevant |
| T-plan01:86 (TCP `DOCKER_HOST`) | Deferred (operator decision) to issue #23 |
| T-plan03:73 (bind mounts within nono-granted paths) | Deferred (operator decision) to issue #24, which needs an ADR change |
| Sockguard alternative | Rejected by operator; ADR 0003 stands |
