# Task 02: Clarify the mount check's profile

**Objective:** Name the launch's sandbox arguments correctly, and prove in one clear test that nono
is asked about the profile the agent runs with.

**Findings** (PR #49):
- F1, thread `5046047594`: "The profile arg is not a grant"
- F2, thread `5046106246`: "The test intent is unclear to me"
- F3, thread `5046119829`: "I don't get this test. The whole plug-in requires a nono profile"

**Files:**
- Modify: `src/runtime-security/profile-application/nono-directory-access.ts`
- Modify: `test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`
- Modify: `plans/2026-12-23-opencode-playwright-profile/spec.md`

**Dependencies:** Task 01, which also edits `spec.md`.

## Constraints

- A launch without a profile must still refuse Docker workspace mounts. Only its test and the
  checks for an empty or `--`-prefixed value go.
- Do not change the arguments passed to nono.

- [x] **Step 1: Make one test cover the profile of both queries**

In `mount-permission-check.test.ts`:

1. In `FAKE_NONO`, replace the `else` branch with:

   ```sh
   else
     printf '%s\\n' "$@" > "$directory/manifest-arguments"
     pwd -P > "$directory/manifest-directory"
     cat "$directory/manifest.json"
   fi
   ```

2. In `createFixture`, make the profile a plain string:

   ```ts
   const launchWrapFor = (profile: string): PluginLaunchWrap => [
     nono,
     "run",
     "--silent",
     "--profile",
     profile,
     "--workdir",
     workspace,
     "--allow",
     workspace,
     "--",
   ];
   ```

   ```ts
   const check = (profile = "nolabs-ai/opencode") =>
     checkMountPermission(workspace, launchWrapFor(profile), { deadline: hookDeadlineFrom() });
   ```

3. Replace the test "nono is asked about the workspace directory with the profile and grants the
   agent runs with" with:

   ```ts
   test("nono is asked about the workspace directory with the profile and grants the agent runs with", async (t) => {
     const { root, workspace, check } = await createFixture(t);
     const profile = join(root, "opencode-playwright.json");
     const argumentsOf = async (query: string) =>
       (await readFile(join(root, `${query}-arguments`), "utf8")).trim().split("\n");

     await check(profile);

     assert.deepEqual(await argumentsOf("why"), [
       "why",
       "--json",
       "--profile",
       profile,
       "--workdir",
       workspace,
       "--allow",
       workspace,
       "--path",
       workspace,
       "--op",
       "readwrite",
     ]);
     assert.deepEqual(await argumentsOf("manifest"), [
       "profile",
       "show",
       profile,
       "--format",
       "manifest",
     ]);
     assert.equal((await readFile(join(root, "manifest-directory"), "utf8")).trim(), workspace);
   });
   ```

4. Delete the tests "a workspace path denied only by the profile the agent runs with refuses Docker
   workspace mounts" and "an agent launched without a nono profile may not use Docker workspace
   mounts". The existing test for a denied path inside the workspace directory still covers the
   refusal.

- [x] **Step 2: See the test detect the wrong profile**

In `nono-directory-access.ts`, temporarily replace `profile` in the `profile show` query with
`"nolabs-ai/opencode"`, then run:

```bash
node --test test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
```

Expected: only the test from Step 1 fails, on the manifest arguments. Undo the temporary change.

- [x] **Step 3: Rename the arguments and simplify the guard**

In `nono-directory-access.ts`, rename `grantArguments` to `sandboxArgumentsOf`, and the constant
`grants` in `readNonoDirectoryAccess` to `sandboxArguments`, at every use. The two helpers become:

```ts
/** The arguments of a `nono run --silent ... --` command that define its sandbox. */
function sandboxArgumentsOf(launchWrap: PluginLaunchWrap): readonly string[] {
  if (launchWrap[1] !== "run" || launchWrap[2] !== "--silent" || launchWrap.at(-1) !== "--") {
    throw new Error("the agent is not started through nono run");
  }
  return launchWrap.slice(3, -1);
}

/** The profile the agent runs with; both nono queries must use it. */
function profileArgument(sandboxArguments: readonly string[]): string {
  const index = sandboxArguments.indexOf("--profile");
  const profile = index === -1 ? undefined : sandboxArguments[index + 1];
  if (profile === undefined) throw new Error("the agent launch has no nono profile");
  return profile;
}
```

- [x] **Step 4: Update the spec's test list**

In the **Testing** section of `spec.md`, replace:

```markdown
- a path denied only by the launch's own profile refuses Docker workspace mounts, and so does a
  launch without a profile;
```

with:

```markdown
- the Docker workspace mount check asks nono about the profile the launch names;
```

- [x] **Step 5: Verify and commit**

```bash
pnpm run format
node --test test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
pnpm run typecheck
pnpm test
pnpm run format:check
git diff --check
```

Expected: every command exits 0, and formatting changed only this task's files.

```bash
git add src/runtime-security/profile-application/nono-directory-access.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts plans/2026-12-23-opencode-playwright-profile/spec.md
git commit -m "test: show that the mount check asks about the launch's own profile (#48)"
```

Expected: only these three files are committed.
