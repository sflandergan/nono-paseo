# Task 5: Comments and README

**Objective:** Explain why `ResolvedPath` exists and which directory `scope` is, and rewrite the README's `ln` advice (F8, F9, F10).

**Dependencies:** none. No behaviour changes.

**Files**

- Modify: `src/runtime-security/docker-access/resolved-path.ts`, `src/runtime-security/profile-application/apply-profile.ts`, `README.md`

## Steps

- [ ] In `resolved-path.ts`, add a comment to the type:

```ts
/**
 * Kept apart from `AbsolutePath`, so that the Docker request policy cannot judge a path whose
 * symlinks were not followed: such a path can look inside the workspace directory and lead out.
 */
export type ResolvedPath = AbsolutePath & { readonly [resolvedPathBrand]: "ResolvedPath" };
```

- [ ] In the same file, replace the comment on `parseResolvedPath`:

```ts
/**
 * A normalised absolute path, or `null`. It cannot check that symlinks were followed; the caller
 * vouches for that. Production code gets resolved paths from `resolveSymlinks`.
 */
```

- [ ] In `ApplyProfileOptions` (`apply-profile.ts`), replace the comment on `scope`:

```ts
/**
 * The directory the profile is applied to: the workspace directory, or the requested directory
 * for an agent without a workspace. The agent may start in a subdirectory of it. Resolved from
 * the request when omitted.
 */
```

- [ ] In `README.md`, section "Docker workspace mounts", replace "To make the two swap-based risks harder, you can require approval for `ln`, or deny it, in your OpenCode configuration:" with:

```markdown
Docker already refuses a symlink inside the workspace that leads out of it. The remaining risk is an
agent replacing the workspace directory, or a parent of a missing source, with a symlink. To make
that harder, have OpenCode ask before running `ln`. Put this rule after broader shell rules, because
the last match wins:
```

  Keep the configuration example and the paragraph "This is a hurdle, not protection: …" below it.
- [ ] Read `git diff`: only these comments and this README passage changed.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0.
- [ ] Commit the changed files:

```text
Explain resolved paths, the profile scope, and the ln advice (#24)
```
