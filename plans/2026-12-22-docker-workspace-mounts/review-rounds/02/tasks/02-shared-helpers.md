# Task 2: Shared helpers

**Objective:** Keep one JSON parse-or-null helper and one error code check (F4).

**Dependencies:** none. Behaviour does not change, so the existing tests are the safety net.

**Files** (under `src/runtime-security/`)

- Create: `parse-json.ts`
- Modify: `docker-access/docker-daemon-client.ts`, `docker-access/docker-daemon-proxy/daemon-reply-body.ts`, `docker-access/saved-agent-docker-objects.ts`, `docker-access/agent-docker-objects-file.ts`, `profile-application/directory-path.ts`, `profile-application/file-path.ts`

Leave the parsers in `nono.ts`, `nono-directory-access.ts`, `docker-cli-plugins.ts`, and `strict-json.ts` alone: they handle invalid input differently. Leave the private helpers in test files alone too.

## Steps

- [ ] Create `parse-json.ts`:

```ts
/** Parses JSON text whose validity is not known. */

/** The parsed value; `null` for empty or invalid JSON, and for the JSON value `null`. */
export function parseJsonOrNull(text: string): unknown {
  if (text === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
```

- [ ] Delete `parseJsonOrNull` from `docker-daemon-client.ts` and import it from `../parse-json.ts`. In `daemon-reply-body.ts`, import it from `../../parse-json.ts`.
- [ ] In `saved-agent-docker-objects.ts`, delete `parseJson`, import `parseJsonOrNull` from `../parse-json.ts`, and use it in `parseSavedAgentDockerObjects`.
- [ ] In `agent-docker-objects-file.ts`, delete `isMissingPath`, import `hasErrorCode` from `../error-code.ts`, and replace both calls with `hasErrorCode(error, "ENOENT")`.
- [ ] In `directory-path.ts` and `file-path.ts`, delete `isMissingPathError`, import `hasErrorCode` from `../error-code.ts`, and replace the call:

```ts
if (hasErrorCode(error, "ENOENT") || hasErrorCode(error, "ENOTDIR")) {
```

- [ ] Run `grep -rnE "isMissingPath|function parseJson\b" src`. It prints nothing.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0.
- [ ] Commit the changed files:

```text
Share the JSON and missing path helpers (#24)
```
