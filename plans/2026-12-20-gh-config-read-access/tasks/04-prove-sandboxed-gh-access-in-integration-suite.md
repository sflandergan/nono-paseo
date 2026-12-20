# Task 04 — Prove sandboxed gh access in the integration suite

**Objective:** In the Docker integration suite, a sandboxed turn reads the seeded host GitHub CLI
configuration (`gh auth token` prints the stub token, `gh config get git_protocol` prints
`https`) while `gh config set` is refused and leaves the host files unchanged; an agent opened
without the configuration directory still launches with no gh grant.

**Dependencies:** Task 03 (the grant must exist for the green run; the launch-grants assertion
in `nono-policy.ts` must expect it). This task completes the verification baseline in
`docs/TESTING.md` for the feature.

**Files:**

- Create: `test/integration/scenarios/github-cli-configuration.ts`
- Modify: `test/integration/profile-application.test.ts` (import and suite step)
- Modify: `test/integration/support/fixture-worktree.ts` (configuration directory constant)
- Modify: `test/integration/support/nono-policy.ts` (`assertLaunchGrants` expected read grants)
- Modify: `test/integration/support/container.ts` (deterministic empty `GH_CONFIG_DIR` /
  `XDG_CONFIG_HOME` for the daemon)
- Modify: `test/integration/Dockerfile` (seeded configuration payload; pinned `gh` install)

**Interfaces:**

- Consumes: `runScriptedTurn(environment, agent, token, commands)` and `assertSuccess(call)`
  from `test/integration/support/sandboxed-turn.ts`; `readContainerFile(container, path)` and
  `execInContainer(container, command)` from `test/integration/support/commands.ts`;
  `createAgent(environment, marker, title)` from `test/integration/support/agents.ts`;
  `findAgentServer(container, marker, agentId)` and `findNonoParent(server)` from
  `test/integration/support/opencode-server-processes.ts`.
- Produces: the seeded payload at `/opt/integration-home/.config/gh/` in the test image
  (materialized into `/home/paseo/.config/gh/` at container start by the existing runtime
  command in `container.ts`), the exported `GITHUB_CLI_CONFIGURATION_DIRECTORY` constant
  (`"/home/paseo/.config/gh"`), and suite step
  `"a sandboxed agent reads the host GitHub CLI configuration and cannot change it"`.

- [ ] **Step 1: Write the failing scenario and wire it in**

Create `test/integration/scenarios/github-cli-configuration.ts` with this exact content:

```ts
import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { createAgent } from "../support/agents.ts";
import { execInContainer, readContainerFile } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { GITHUB_CLI_CONFIGURATION_DIRECTORY, uniqueName } from "../support/fixture-worktree.ts";
import { findAgentServer, findNonoParent } from "../support/opencode-server-processes.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

/** The GitHub CLI configuration files the sandboxed agent may read but not change. */
const CONFIG_PATH = `${GITHUB_CLI_CONFIGURATION_DIRECTORY}/config.yml`;
const HOSTS_PATH = `${GITHUB_CLI_CONFIGURATION_DIRECTORY}/hosts.yml`;
const MOVED_DIRECTORY = `${GITHUB_CLI_CONFIGURATION_DIRECTORY}.moved-by-integration`;

/**
 * Proves a sandboxed turn reads the host GitHub CLI configuration (the seeded token and
 * `git_protocol`) through the read-only launch grant while `gh config set` is refused and leaves
 * the host files unchanged, and that an agent still opens without the grant when the
 * configuration directory is absent.
 */
export async function scenarioGitHubCliConfiguration(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const configBefore = await readContainerFile(environment.container, CONFIG_PATH);
  const hostsBefore = await readContainerFile(environment.container, HOSTS_PATH);
  const expectedToken = seededToken(hostsBefore);
  const calls = await runScriptedTurn(environment, agent, uniqueName("gh-config"), {
    authToken: "gh auth token",
    configValue: "gh config get git_protocol",
    changeConfig: "gh config set git_protocol ssh",
  });

  assertSuccess(calls.authToken);
  assert.ok(
    calls.authToken.output.includes(expectedToken),
    `gh auth token did not print the seeded token: ${calls.authToken.output}`,
  );
  assertSuccess(calls.configValue);
  assert.equal(calls.configValue.output.trim(), "https");
  assert.notEqual(
    calls.changeConfig.exitCode,
    0,
    "gh config set succeeded inside a read-only directory",
  );
  assert.match(calls.changeConfig.output, /permission denied|operation not permitted/i);
  assert.deepEqual(await readContainerFile(environment.container, CONFIG_PATH), configBefore);
  assert.deepEqual(await readContainerFile(environment.container, HOSTS_PATH), hostsBefore);
  t.diagnostic(
    `GitHub CLI configuration turn: ${JSON.stringify({
      authTokenExitCode: calls.authToken.exitCode,
      configValueExitCode: calls.configValue.exitCode,
      changeConfigExitCode: calls.changeConfig.exitCode,
      changeConfigOutput: calls.changeConfig.output.slice(0, 300),
    })}`,
  );

  await assertOpeningWithoutGitHubCliConfiguration(t, environment);
}

function seededToken(hosts: Buffer): string {
  const token = /oauth_token:\s*(\S+)/.exec(hosts.toString("utf8"))?.[1];
  assert.ok(token, "the seeded hosts.yml holds no oauth_token");
  return token;
}

async function assertOpeningWithoutGitHubCliConfiguration(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const moved = await execInContainer(environment.container, [
    "mv",
    GITHUB_CLI_CONFIGURATION_DIRECTORY,
    MOVED_DIRECTORY,
  ]);
  assert.equal(
    moved.exitCode,
    0,
    `could not move the GitHub CLI configuration aside: ${moved.stderr}`,
  );
  try {
    const marker = uniqueName("gh-missing");
    const agent = await createAgent(
      environment,
      marker,
      "no GitHub CLI configuration directory",
    );
    const server = await findAgentServer(environment.container, marker, agent.id);
    const nono = findNonoParent(server);
    assert.ok(nono, "the dedicated OpenCode server has no nono parent");
    assert.equal(
      readGrantValues(nono.cmd.split(" ")).includes(GITHUB_CLI_CONFIGURATION_DIRECTORY),
      false,
      `the launch grants a missing GitHub CLI configuration directory: ${nono.cmd}`,
    );
    t.diagnostic(`launch without a GitHub CLI configuration directory: ${nono.cmd}`);
  } finally {
    const restored = await execInContainer(environment.container, [
      "mv",
      MOVED_DIRECTORY,
      GITHUB_CLI_CONFIGURATION_DIRECTORY,
    ]);
    assert.equal(
      restored.exitCode,
      0,
      `could not restore the GitHub CLI configuration: ${restored.stderr}`,
    );
  }
}

function readGrantValues(args: readonly string[]): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length - 1; index += 1) {
    if (args[index] === "--read") values.push(args[index + 1] as string);
  }
  return values;
}
```

Add the directory constant in `test/integration/support/fixture-worktree.ts` after the
`TMP_LINK` export:

```ts
export const GITHUB_CLI_CONFIGURATION_DIRECTORY = "/home/paseo/.config/gh";
```

Update `assertLaunchGrants` in `test/integration/support/nono-policy.ts`: extend the
`fixture-worktree.ts` import with `GITHUB_CLI_CONFIGURATION_DIRECTORY`; in the doc comment
replace `a read-only grant for exactly the OpenCode runtime directory;` with
`read-only grants for exactly the OpenCode runtime directory and the GitHub CLI configuration
directory;`; and replace:

```ts
  const readOnlyDirectories = [probe.runtimeDirectory];
  assert.deepEqual(
    grants.readOnlyLaunchGrants,
    readOnlyDirectories,
    `the launch must add a read-only grant for the OpenCode runtime directory: ${grants.command}`,
  );
```

with:

```ts
  const readOnlyDirectories = [probe.runtimeDirectory, GITHUB_CLI_CONFIGURATION_DIRECTORY];
  assert.deepEqual(
    grants.readOnlyLaunchGrants,
    readOnlyDirectories,
    `the launch must add read-only grants for exactly the OpenCode runtime directory and the GitHub CLI configuration directory: ${grants.command}`,
  );
```

In `test/integration/support/container.ts`, add these entries to the `withEnvironment` object
(in `configureContainer`, after `NONO_PASEO_DOCKER_BUILDER_IDLE_MS`):

```ts
      // Empty values fall through, so the daemon resolves the seeded $HOME/.config/gh exactly
      // as a host login does, independent of the base image.
      GH_CONFIG_DIR: "",
      XDG_CONFIG_HOME: "",
```

In `test/integration/profile-application.test.ts`, add the import after the
`paseo-plugin-read-only` import:

```ts
import { scenarioGitHubCliConfiguration } from "./scenarios/github-cli-configuration.ts";
```

and add this step after the `"the Paseo OpenCode plugin asset is readable but not writable"`
step:

```ts
  await runStep(
    t,
    "a sandboxed agent reads the host GitHub CLI configuration and cannot change it",
    () => scenarioGitHubCliConfiguration(t, environment, agent),
  );
```

Seed the configuration payload in `test/integration/Dockerfile`, after the
`nono pull nolabs-ai/opencode@0.4.2` RUN block (the payload under `/opt/integration-home` is
materialized into the real home at container start; the stub token is read back from the file
by the scenario, so it is stated only here):

```dockerfile
# Seed the host GitHub CLI configuration the integration scenario reads. It lives in the payload
# copied to /opt so the runtime materializes it into the real home. The hosts.yml login holds a
# stub token in the file; no keyring is involved and no network is needed.
RUN mkdir -p /opt/integration-home/.config/gh \
    && printf 'git_protocol: https\nprompt: disabled\n' > /opt/integration-home/.config/gh/config.yml \
    && printf 'github.com:\n    user: integration-user\n    oauth_token: gho_integration_stub_token_0001\n' > /opt/integration-home/.config/gh/hosts.yml \
    && chmod 600 /opt/integration-home/.config/gh/hosts.yml
```

- [ ] **Step 2: Run the integration suite to verify it fails**

Run: `pnpm build && pnpm test:integration`
Expected: FAIL at the new step — `assertSuccess(calls.authToken)` reports a non-zero exit
because the image has no `gh` binary yet (shell exit 127, "gh: not found"). All earlier steps,
including the updated launch-grants assertion, pass. The suite builds a disposable image and
drives real sandboxed turns, so this run takes minutes, not seconds.

- [ ] **Step 3: Install the pinned gh in the test image**

In `test/integration/Dockerfile`, after the Docker CLI plugin copy lines and before
`ARG OPENCODE_VERSION=2.3.2`, insert (checksums are the SHA-256 digests of the
`gh_2.108.0_linux_{amd64,arm64}.tar.gz` assets of the `v2.108.0` release, the version the spec
measured on macOS):

```dockerfile
# gh runs inside sandboxed turns against the seeded host configuration. The tarballs extract to
# gh_<version>_linux_<arch>/bin/gh.
ARG GH_VERSION=2.108.0
RUN set -eux; \
    arch="$(uname -m)"; \
    case "${arch}" in \
      x86_64|amd64) suffix="amd64"; checksum="09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e" ;; \
      aarch64|arm64) suffix="arm64"; checksum="46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02" ;; \
      *) echo "unsupported build architecture: ${arch}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/gh.tar.gz \
      "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${suffix}.tar.gz"; \
    echo "${checksum}  /tmp/gh.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/gh.tar.gz -C /tmp; \
    install -m 0755 "/tmp/gh_${GH_VERSION}_linux_${suffix}/bin/gh" /usr/local/bin/gh; \
    rm -f /tmp/gh.tar.gz
```

In the final verification RUN block, replace the last two lines:

```dockerfile
    && docker compose version
```

with:

```dockerfile
    && docker compose version \
    && gh --version
```

- [ ] **Step 4: Run the integration suite to verify it passes**

Run: `pnpm run format`
Expected: reformats the touched TypeScript files if needed; no other output.

Run: `pnpm build && pnpm test:integration`
Expected: PASS — every step succeeds, including
`a sandboxed agent reads the host GitHub CLI configuration and cannot change it` (the seeded
token is printed, `git_protocol` reads `https`, `gh config set` is refused, both host files are
byte-identical afterwards, and the agent opened with the directory moved aside launches with no
gh read grant).

Run: `pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: PASS (the full gate from `docs/TESTING.md`, in order, with the integration suite
above).

- [ ] **Step 5: Commit**

```bash
git add test/integration/Dockerfile test/integration/support/container.ts test/integration/support/fixture-worktree.ts test/integration/support/nono-policy.ts test/integration/scenarios/github-cli-configuration.ts test/integration/profile-application.test.ts
git commit -m "Cover sandboxed gh configuration access in the integration suite (#32)"
```
