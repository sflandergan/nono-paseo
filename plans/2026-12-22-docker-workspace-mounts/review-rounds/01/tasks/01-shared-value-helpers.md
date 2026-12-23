# Task 1: Shared value helpers

**Objective:** Use one JSON object check, a `FilePath` for the nono executable, and parameter names that say what is parsed (F11, F16, F17).

**Dependencies:** none. Behaviour does not change, so the existing tests are the safety net.

**Files** (under `src/runtime-security/` unless stated)

- Create: `json-object.ts`
- Modify: `docker-access/strict-json.ts` and every file importing `isJsonObject` from it
- Modify: `profile-application/file-path.ts`, `nono-command.ts`, `nono-directory-access.ts`, `nono.ts` (all in `profile-application/`)
- Modify: `absolute-path.ts`, `docker-access/resolved-path.ts`, `docker-access/docker-workspace-mounts/host-bind-source.ts`, `docker-access/request-policy/route-policies/container-create/host-bind-mounts.ts`

## Steps

- [ ] Create `json-object.ts` and delete `isJsonObject` from `strict-json.ts`:

```ts
/** Recognises a JSON object among parsed, untrusted JSON values. */

/** True for a JSON object (not an array or null). */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
```

- [ ] Find the importers with `grep -rln isJsonObject src` and import it from `json-object.ts` by the right relative path. `docker-request-policy.ts` and `daemon-route-policies.ts` keep importing `parseStrictJson` from `strict-json.ts`.
- [ ] In `nono-directory-access.ts`, delete `isRecord` and use `isJsonObject`.
- [ ] In `file-path.ts`, extend the role: `export type FileRole = "Docker CLI plugin" | "nono executable";`
- [ ] In `nono-command.ts`, change `runNono`'s parameter to `executable: FilePath`.
- [ ] In `nono.ts`, make `findNonoExecutable` return `Promise<FilePath>`: replace `return await realpath(candidate);` with `return await resolveFilePath(candidate, "nono executable");`, inside the existing `try`. Change every `executable: string` parameter to `executable: FilePath`, and drop the `realpath` import if nothing else uses it.
- [ ] In `readNonoDirectoryAccess`, resolve the executable after `grantArguments`, and pass it to `runNono`:

```ts
const executable = await resolveFilePath(nonoCommand[0], "nono executable");
```

- [ ] Rename the `value` parameter: `parseAbsolutePath(path: unknown)`, `parseResolvedPath(path: unknown)`, `parseHostBindSource(source: unknown)`, `parseContainerPath(path: unknown)`.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0. `grep -rn "isRecord\|executable: string" src` prints nothing.
- [ ] Commit the changed files:

```text
Share the JSON object check and type the nono executable (#24)
```
