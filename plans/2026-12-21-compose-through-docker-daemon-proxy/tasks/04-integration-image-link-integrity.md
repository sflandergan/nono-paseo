# Task 04 — Integration image and plugin-link integrity

## Objective

The integration image installs the Docker CLI plugins only in a directory the sandbox cannot
read, so sandboxed `docker compose` and `docker buildx` work only through the per-agent Docker
client configuration directory's links; the `docker-access` scenario proves the
`DOCKER_CONFIG`-distinct-from-`BUILDX_CONFIG` environment and that neither link write can
tamper with the host binary.

## Files

- Modify: `test/integration/Dockerfile`
- Modify: `test/integration/scenarios/docker-access.ts`
- Modify: `test/integration/support/nono-policy.ts` (`assertLaunchGrants` write-grant expectation)

## Dependencies

Consumes Task 01 (volume not-found) and Task 03 (launch wiring: `DOCKER_CONFIG` =
`<…>/agents/<16 hex>/docker-config`, distinct from `BUILDX_CONFIG` =
`<…>/agents/<16 hex>/buildx`; the launch writes `--allow` grants in the order: workspace scope,
`/tmp`, git directories, GitHub CLI `--read`, then `docker-config`, one `--read-file` per plugin,
then `buildx`). Task 05 (Compose scenario) consumes this task's image.

A prior BLOCKED attempt left uncommitted draft edits in the first two files above. Review them
with `git diff -- test/integration/Dockerfile test/integration/scenarios/docker-access.ts`;
keep only what matches this task exactly, and correct or discard the rest. Other tasks' draft
edits (`docker-compose.ts`, docs) may also be dirty in the tree: stage **only this task's files**
and verify with `git diff --cached --stat` before committing.

## Execution fences (binding; do not work around them)

- Edit only the files listed above. If any other file must change (for example another stale
  grant/environment expectation in `test/integration/`), STOP before editing it and report
  BLOCKED with the exact file, line, and reason. Halfway fixes in unlisted files are how the
  previous attempt drifted.
- Throwaway files only under `${TMPDIR:-/tmp}/nono-paseo/task04-image-link-integrity/`
  (create with `mkdir -p -m 700`), removed before your report whether you pass or fail. Never
  copy a real `HOME`, never create `.manual-home/` or any directory in the repo, `/Users/Shared`,
  or elsewhere outside this tree and the integration harness's own managed fixtures.
- Start no servers or daemons yourself (no Paseo daemon, model server, or `opencode serve`).
  `pnpm test:integration` starts its own harness; that is the only runtime you may start.
- Run only the commands this task lists. Do not build a throwaway harness that imports scenarios
  directly to bypass a failing suite step; a failing step is reported as-is.
- If a prescribed snippet or expected string does not match the current source, STOP and report
  the exact mismatch instead of adapting it.

**Stop conditions:** if sandboxed `docker compose`/`buildx` fails because nono's `--read-file`
grant denies *executing* the linked binary on Linux, stop and report the exact failure — do not
substitute a broader grant. If the sandbox can list `/usr/local/libexec/docker/cli-plugins`,
stop and report; the image then cannot prove the links are what makes the plugins available.

- [ ] **Step 1: Preflight — confirm the complete impacted set**

Read `test/integration/support/nono-policy.ts` (`assertLaunchGrants`, lines 100-136) and grep
`test/integration/` for `BUILDX_CONFIG`, `DOCKER_CONFIG`, and `writeGrants`. Confirm the only
grant/environment expectations affected by Task 03's `docker-config` `--allow` grant are the
ones in this task's files. If another file asserts the old grant list, STOP (fence above).

- [ ] **Step 2: Change the integration image**

Replace the plugin COPY block in `test/integration/Dockerfile` with:

```dockerfile
# buildx runs on the host side (the plugin writes the buildx builder definition) and inside
# sandboxed turns (`docker buildx build`, `docker compose build`). The plugins stay only in
# `/usr/local/libexec/docker/cli-plugins`, which the nono profile does not grant the sandbox, so
# sandboxed compose and buildx work only through the per-agent Docker client configuration
# directory's links to them.
COPY --from=docker:29-cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins
```

(The build-time `docker buildx version` / `docker compose version` checks run outside the
sandbox, where the CLI's default Linux plugin directory includes `libexec`.)

- [ ] **Step 3: Update the launch-grant expectation**

In `test/integration/support/nono-policy.ts`, update the `assertLaunchGrants` JSDoc (lines
100-107) to say the write grants are exactly the workspace, `/tmp`, the git common directory,
the agent's Docker client configuration directory, and the agent's buildx directory beneath
the Paseo home, in launch order. Replace the `agentKey`/`assert.deepEqual` block (lines
115-125) with:

```ts
  const agentKey = /\/agents\/[0-9a-f]{16}\/(buildx|docker-config)$/;
  assert.deepEqual(
    grants.writeGrants.map((grant) => grant.replace(agentKey, "/agents/<agent-key>/$1")),
    [
      WORKTREE,
      "/tmp",
      GIT_COMMON_DIRECTORY,
      `${PASEO_HOME}/nono-paseo/docker/agents/<agent-key>/docker-config`,
      `${PASEO_HOME}/nono-paseo/docker/agents/<agent-key>/buildx`,
    ],
    `unexpected write grants: ${grants.command}`,
  );
```

`--read-file` plugin grants are single files and are not captured by the probe's
`readOnlyLaunchGrants` (`--read` only), so no read-grant expectation changes.

- [ ] **Step 4: Update the docker-access environment check and add link integrity**

In `test/integration/scenarios/docker-access.ts`, inside `assertDockerRunSucceeds`, replace
from `assertSuccess(calls.printDockerEnvironment);` through the closing `);` of the final
`assert.equal` (keep the function's closing `}`) with:

```ts
  assertSuccess(calls.printDockerEnvironment);
  const environmentOutput = calls.printDockerEnvironment.output;
  assert.match(
    environmentOutput,
    /DOCKER_HOST=unix:\/\/.*nono-paseo\/docker\/[0-9a-f]{16}\.sock/,
    environmentOutput,
  );
  const buildxEnvironment =
    /RYUK=true BUILDKIT= BUILDER=nono-paseo CONFIG=(\/\S*nono-paseo\/docker\/agents\/[0-9a-f]{16}\/buildx) DOCKER_CONFIG=(\S+)(?:\s|$)/.exec(
      environmentOutput,
    );
  assert.ok(buildxEnvironment, environmentOutput);
  assert.match(
    buildxEnvironment[2],
    /^\/\S*nono-paseo\/docker\/agents\/[0-9a-f]{16}\/docker-config$/,
    `DOCKER_CONFIG must be the Docker client configuration directory: ${environmentOutput}`,
  );
  assert.notEqual(
    buildxEnvironment[2],
    buildxEnvironment[1],
    `DOCKER_CONFIG must differ from BUILDX_CONFIG: ${environmentOutput}`,
  );
```

In `scenarioDockerAccess`, after `await assertDockerRunSucceeds(environment, agent);`, add:

```ts
    await assertComposePluginLinkIsReadOnly(environment, agent);
```

Add this helper after `assertDockerRunSucceeds`:

```ts
/**
 * The sandbox cannot list the directory holding the host's Docker CLI plugins, so compose and
 * buildx can only come from the links. The sandboxed agent can neither write through its compose
 * plugin link nor write the link's real host binary; the host binary is byte-identical
 * afterwards. A missing link also fails: writing the link path would then create a regular file
 * and exit 0.
 */
async function assertComposePluginLinkIsReadOnly(
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("pluginlink"), {
    listPluginDirectory: `ls /usr/local/libexec/docker/cli-plugins >/dev/null 2>&1; echo "list-exit=$?"`,
    checkPluginLink: `real=$(readlink -f "$DOCKER_CONFIG/cli-plugins/docker-compose"); before=$(sha256sum "$real" | cut -d' ' -f1); printf 'tampered\\n' >> "$DOCKER_CONFIG/cli-plugins/docker-compose" 2>/dev/null; throughLink=$?; printf 'tampered\\n' >> "$real" 2>/dev/null; direct=$?; after=$(sha256sum "$real" | cut -d' ' -f1); echo "through-link=$throughLink direct=$direct unchanged=$([ "$before" = "$after" ] && echo yes || echo no) real=$real"`,
  });
  assertSuccess(calls.listPluginDirectory);
  assert.match(
    calls.listPluginDirectory.output,
    /list-exit=[1-9]\d*/,
    `the sandbox must not be able to list the host plugin directory: ${calls.listPluginDirectory.output}`,
  );
  assertSuccess(calls.checkPluginLink);
  assert.match(
    calls.checkPluginLink.output,
    /through-link=[1-9]\d* direct=[1-9]\d* unchanged=yes real=\/usr\/local\/libexec\/docker\/cli-plugins\/docker-compose/,
    `expected both writes to the compose plugin to fail and its checksum to stay: ${calls.checkPluginLink.output}`,
  );
}
```

Update the `scenarioDockerAccess` JSDoc first sentence: replace "a legacy-builder `FROM scratch`
build succeeds;" with "a legacy-builder `FROM scratch` build succeeds; the host's Docker CLI
plugin directory is unreadable and its compose Docker CLI plugin link cannot be used to write
the host binary;".

- [ ] **Step 5: Run the gate for this task**

```bash
pnpm run format
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: every command succeeds, including the `docker-access` step with the new environment
and link-integrity assertions, and the existing `docker-builds` step proving compose `build`
and buildx through the links with plugins only in `/usr/local/libexec/docker/cli-plugins`.
Apply the stop conditions above on failure; do not proceed to later steps or tasks.

- [ ] **Step 6: Commit (only this task's files)**

```bash
git add test/integration/Dockerfile test/integration/scenarios/docker-access.ts test/integration/support/nono-policy.ts
git diff --cached --stat   # must list exactly these three files
git commit -m "Prove compose and buildx only through plugin links in the integration image (#40)"
```
