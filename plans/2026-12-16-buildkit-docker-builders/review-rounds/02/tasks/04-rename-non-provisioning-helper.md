# Task 04 — Rename the non-provisioning Docker builder test helper

**Objective:** The proxy test helper whose name says nothing (`inertDockerBuilderFor`) is named for
what it does.

**Feedback:** 4989056391, 4989068010.

## Context

`inertDockerBuilderFor(agentId)` in
`test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts` returns an
`AgentDockerBuilder` that provisions nothing and watches no connection, for proxy tests of other
behavior. Importers: `docker-daemon-proxy.test.ts`, `daemon-version-and-reachability.test.ts`,
`agent-docker-object-changes.test.ts`.

## Files

- Modify: `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts`
- Modify: the three importing test files above.

## Steps

- [x] Rename `inertDockerBuilderFor` to `nonProvisioningDockerBuilderFor` in its declaration and
  every importer and use. Keep its JSDoc ("A Docker builder that provisions nothing and watches no
  connections, for proxy tests of other behavior").
- [x] **Verify:** `grep -rn inertDockerBuilderFor test` prints nothing.
- [x] **Run**
  `node --test test/runtime-security/docker-access/docker-daemon-proxy/*.test.ts` and
  `pnpm run typecheck`. Expected: all pass.
- [x] **Commit:** `Name the proxy test's non-provisioning Docker builder for what it does`.
