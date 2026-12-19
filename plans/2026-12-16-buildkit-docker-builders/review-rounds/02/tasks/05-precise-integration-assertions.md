# Task 05 — Precise integration assertions

**Objective:** The integration helpers fail for the wrong reason: `assertDockerRefused` must prove
the refusal's reason, and `assertLaunchGrants` must assert the write grants in one consistent way.

**Feedback:** 4988999429, 4989011176.

## Context

- `test/integration/support/docker-refusal.ts` exports
  `assertDockerRefused(call, label)`. It accepts any non-zero exit whose output contains
  `nono-paseo:` anywhere, so a crash that mentions the plugin, or a refusal for the wrong reason,
  passes. Call sites: `test/integration/scenarios/docker-access.ts` (`assertHostEscapesRefused`:
  host bind mount, privileged container, exec into a harness container) and
  `test/integration/scenarios/docker-builds.ts` (`assertDaemonBuildKitRefused`: a build sent to
  the daemon's own BuildKit).
- `test/integration/support/nono-policy.ts` `assertLaunchGrants` checks the write grants with a
  length `equal`, a `deepEqual` on the first three grants, and a regex `match` on the fourth.
- The agent's buildx directory is
  `<PASEO_HOME>/nono-paseo/docker/agents/<16 hex agent key>/buildx`; the key is not known to the
  test.

## Files

- Modify: `test/integration/support/docker-refusal.ts`
- Modify: `test/integration/scenarios/docker-access.ts`
- Modify: `test/integration/scenarios/docker-builds.ts`
- Modify: `test/integration/support/nono-policy.ts`

## Steps

- [x] **`assertDockerRefused`.** Add a required third parameter `reason: RegExp`: the part of the
  plugin's refusal message that names why. Assert, in this order: the call exists; the exit code is
  not zero; the output matches `reason`; the output contains `nono-paseo:`. Keep the failure
  messages that print `call.output`. Update the JSDoc.
- [x] **Call sites.** Pass the reason each refusal really gives. Confirm each text in the policy
  source or its unit tests before writing the pattern:
  - host bind mount: `/host bind mount "\/etc" is not allowed/`
    (`container-create-policy.test.ts`, the `host bind mount` reason);
  - privileged container: `/Privileged must be empty for sandboxed agents/`;
  - exec into a harness container: the "does not belong to this agent" reason from
    `request-policy/agent-docker-object-checks.ts` (use the exact wording found there);
  - default builder: `/build with the "nono-paseo" builder/` (the `BUILDKIT_HINT` in
    `request-policy/docker-request-policy.ts`).
  If a real refusal's text differs from the unit-tested text (the docker CLI may add a prefix),
  match the plugin's own wording only.
- [x] **`assertLaunchGrants`.** Replace the length `equal`, the destructure, the two-part
  assertion, and the regex with one comparison:
  ```ts
  const agentKey = /\/agents\/[0-9a-f]{16}\/buildx$/;
  assert.deepEqual(
    grants.writeGrants.map((grant) => grant.replace(agentKey, "/agents/<agent-key>/buildx")),
    [WORKTREE, "/tmp", GIT_COMMON_DIRECTORY, `${PASEO_HOME}/nono-paseo/docker/agents/<agent-key>/buildx`],
    `unexpected write grants: ${grants.command}`,
  );
  ```
  Keep the loop that checks no write grant contains a read-only directory. Remove the
  `escapeRegExp` import from this file if nothing else here uses it (leave its export in
  `commands.ts`). Update the function's JSDoc only if it no longer matches.
- [x] **Run** `pnpm run typecheck` and `pnpm run format:check`. The integration run happens in the
  final gate (task 07).
- [x] **Commit:** `Make the integration refusal and launch-grant assertions precise`.
