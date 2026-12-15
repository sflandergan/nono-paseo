# 07 — Unknown fields and parameters

**Objective:** A field or query parameter the Docker request policy does not list is called
"unknown" everywhere — code, denial messages agents see, test titles, and docs — instead of
"unreviewed".

**Branch:** `feature/14-docker-access`.

**Findings:** operator decision D5. Threads 4937491530, 4937509105, and the wording part of
4937499639.

**Dependencies:** task 06.

**Files (modify):**
- `src/runtime-security/docker-access/request-policy/docker-request-policy.ts`
- `src/runtime-security/docker-access/request-policy/request-fields.ts`
- `docs/features/docker-access.md`
- `docs/adr/0003-docker-access-through-filtering-proxy.md`
- every test found by `grep -rln "unreviewed\|reviewed" test`

## Scope

- **In scope:** fields and query parameters. Every field the policy deliberately refuses is listed
  (for example as `mustBeEmpty`), so an unlisted one is unknown to the policy.
- **Out of scope:** the glossary term **Reviewed Docker API version** and
  `REVIEWED_DOCKER_API_VERSION` (operator decision: keep). Also leave `ReviewedDockerRequest`,
  `reviewRequestFields`, and `DockerFieldPolicy.review` alone: they name the act of judging,
  not the unknown-field case.

## Changes

| Location | Current | New |
|---|---|---|
| `docker-request-policy.ts:131-132,199-207` | `firstUnreviewedQueryParameter`, local `unreviewed`, message `unreviewed parameter "x" is not allowed` | `firstUnknownQueryParameter`, `unknown`, `unknown parameter "x" is not allowed` |
| `request-fields.ts:41` (comment), `:110` | `unreviewed parameter "x" is not allowed` | `unknown parameter "x" is not allowed` |
| `request-fields.ts:126,165-169` | `unreviewedFieldReason`, `unreviewed field "f" in L is not allowed`, local `reviewed` | `unknownFieldReason`, `unknown field "f" in L is not allowed`, local `listedField` |
| `docs/features/docker-access.md:11` | "unreviewed fields" | "unknown fields" |
| `docs/adr/0003-…:26` | "unreviewed fields" | "unknown fields" |
| Test reason assertions | `unreviewed parameter/field …` | `unknown parameter/field …` |
| Test titles | "an unreviewed field/parameter …", "reviewed credentials", "the reviewed query parameters" | "an unknown field/parameter …"; drop "reviewed" (e.g. "[registry-login] credentials are forwarded as JSON") |

## Steps

- [ ] **Step 1: Failing test first.** Change the reason assertions in
  `docker-request-policy.test.ts` (the pipeline's query-parameter denial) and
  `request-fields.test.ts` (the unknown-field denial) to the new messages. Run `pnpm test`; they
  fail.
- [ ] **Step 2: Implement** the source renames and messages; update every other test's reason
  assertion and title.
- [ ] **Step 3: Verify.** `grep -rn -i "unreviewed" src test docs README.md` prints nothing.
  `pnpm run typecheck`, `pnpm test`, `pnpm run format`, `pnpm run format:check` all exit 0.
- [ ] **Step 4: Commit.**
  ```bash
  git add src test docs
  git commit -m "fix: call fields and parameters the policy does not list unknown" \
    -m "Agents saw 'unreviewed field' in denials, which describes our review process rather than their request; unknown is the plain term for a field the policy does not list."
  ```
