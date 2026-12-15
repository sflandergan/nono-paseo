# 13 — Test assertions

**Objective:** Every changed test asserts what its title promises, and each behaviour is proved
once at the lowest layer.

**Branch:** `feature/14-docker-access`.

**Findings:** F18.

**Dependencies:** tasks 01–12 (file names below are the post-task-12 names; locate each test by
title if a file moved).

**Files:** tests under `test/runtime-security/docker-access/`.

## Fixes

1. `request-policy/agent-docker-object-checks.test.ts`: the deny tests at review lines 57-60
   ("a container the daemon does not know is denied as not the agent's"), 92-97 (shared network
   checks), and 115-117 (a value that is not a volume name) assert only `denial?.reason`. Assert
   `status` and `reason` together (`assert.deepEqual(denial, { outcome: "deny", status: …,
   reason: … })` or the suite's deny helper). A wrong status must fail.
2. `request-policy/image-route-policies.test.ts:77-90` "[registry-login] a denial never contains
   the password value" only triggers a `tokenfile` denial. Add a case whose denial comes from the
   `password` field itself (`"password": 5` → forbidden `password must be a string`) and assert
   the reason does not contain the value; keep the `tokenfile` case under its own title
   ("[registry-login] an unreviewed field is refused without echoing the password").
3. `docker-daemon-proxy/docker-daemon-proxy.test.ts` (review lines 229-239), the malformed and
   oversized body tests: assert the reply message as well as the 400 status and that nothing was
   forwarded. Replace the open-ended `/^nono-paseo: Privileged must be empty/` (review line 181)
   with the exact message.
4. The order in which anonymous volumes receive generated names is proved in both
   `request-policy/container-create-policy.test.ts:389-407` and
   `request-policy/anonymous-volumes.test.ts:105-125`. Keep the `anonymous-volumes` test (lowest
   layer) and delete the container-create copy.
5. `request-policy/container-operation-route-policies.test.ts:343-371` and
   `request-policy/network-route-policies.test.ts:112, 374` pass module-level fixture rows into the
   listing body handlers and compare with the same objects, so an in-place mutation would go
   unseen. Pass `structuredClone` copies and compare against the untouched originals.

## Steps

- [ ] **Step 1:** Make each change. For 1–3, temporarily break the implementation the test guards
  (wrong status, echoed value, different message) and confirm the strengthened test fails, then
  revert.
- [ ] **Step 2: Verify.** `pnpm test`, `pnpm run format`, `pnpm run format:check` exit 0.
- [ ] **Step 3: Commit.**
  ```bash
  git commit -m "test: assert denial status, reason and password redaction exactly" \
    -m "Several deny tests checked only the reason or only the status, a title promised a password check it never made, and one behaviour was proved twice."
  ```
