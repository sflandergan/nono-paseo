# Task 02 — Drop the agent-request grant test

**Objective:** Delete the unclear agent-request test and keep its one useful assertion, that
`applyProfile` leaves `env` unchanged, in the first GitHub CLI test (finding F2, threads U5 and U8).

**Dependencies:** None. Task 03 runs after this task.

**Files:**

- Modify: `test/runtime-security/profile-application/apply-profile.test.ts`

**Context:** The last three tests in this file cover the GitHub CLI read grant. The third, named
`a GitHub CLI configuration directory requested by the agent does not replace the host's`
(starts about line 763), sets a `GH_CONFIG_DIR` in the request `env` and `metadata` and asserts
only the host directory is granted, plus `assert.deepEqual(result.env, { GH_CONFIG_DIR:
agentChosenPath })`. The resolver takes no request input, so the grant half guards a case with no
evidenced source, and the env half belongs with the grant test. The spec requires that
`applyProfile` leaves `env` unchanged by this feature. `createRequest()` defaults to `env: {}` and
these tests pass `docker: null`, so the result's `env` is `{}`.

- [ ] **Step 1: Delete the agent-request test**

Remove the whole `test("a GitHub CLI configuration directory requested by the agent does not
replace the host's", …)` block, including its leading comment, up to and including its closing
`});`. It is the last test in the file. Leave the first two GitHub CLI tests and everything above
them untouched.

- [ ] **Step 2: Assert the environment is unchanged in the first GitHub CLI test**

In `test("a host GitHub CLI configuration directory adds a read grant", …)`, after the existing
`assert.deepEqual(readDirectories(result.wrap), [...])`, add:

```ts
    assert.deepEqual(result.env, {});
```

- [ ] **Step 3: Remove imports that became unused**

If `resolveDirectoryPath` or any other import is now unused in the file, remove it. Do not remove
an import another test still uses. `pnpm run typecheck` will report unused ones if the project
enables that check; otherwise search the file for each import's name.

- [ ] **Step 4: Verify**

```bash
node --test test/runtime-security/profile-application/apply-profile.test.ts
pnpm run typecheck
pnpm run format:check
```

Expected: all pass. The first GitHub CLI test passes with the new assertion; the file no longer
contains `agent-chosen-gh` or `requested by the agent`.

```bash
grep -n "agent-chosen-gh\|requested by the agent" test/runtime-security/profile-application/apply-profile.test.ts
```

Expected: no output, exit code 1.

- [ ] **Step 5: Commit**

```bash
git add test/runtime-security/profile-application/apply-profile.test.ts
git commit -m "Drop the agent-request GitHub CLI grant test and keep the environment assertion (#32)"
```
