# Task 04 — Integration proof for Compose and plugin links, and documentation

## Objective

Prove through the Docker integration suite that sandboxed `docker compose` and `docker buildx`
work only through the Docker client configuration directory's links (the image no longer installs
the plugins anywhere the sandbox can read), that the links' real binaries cannot be written from
inside the sandbox, and that a Compose project with a named volume and healthcheck completes
`up -d --wait`, `ps`, `port`, `logs`, and `down --volumes --remove-orphans` while a file-backed
`secrets:` project is refused; document the boundary in the feature map, architecture, and
testing docs.

## Files

- Modify: `test/integration/Dockerfile` (lines 23-27)
- Modify: `test/integration/scenarios/docker-access.ts` (environment check lines 83-100; add link-integrity helper)
- Create: `test/integration/scenarios/docker-compose.ts`
- Modify: `test/integration/profile-application.test.ts` (import + one `runStep`)
- Modify docs: `docs/features/docker-access.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`

The existing `docker compose build` step in `docker-builds.ts` and the buildx steps there prove
the links for compose `build` and buildx once the image stops copying plugins into
`/usr/local/lib/docker/cli-plugins`; no change to `docker-builds.ts` is needed.

## Interfaces

- Consumes: Task 01's not-found volume answers; Task 03's launch shape
  (`DOCKER_CONFIG` = `<…>/agents/<16 hex>/docker-config`, distinct from
  `BUILDX_CONFIG` = `<…>/agents/<16 hex>/buildx`).
- Produces: no production API. Scenario helper `scenarioDockerCompose(t, environment)` exported
  from `test/integration/scenarios/docker-compose.ts` and registered in
  `profile-application.test.ts`.

**Stop conditions (spec Risks — do not work around them):**

- If sandboxed `docker compose`/`buildx` fails because nono's `--read-file` grant denies
  *executing* the linked binary on Linux, stop this task, report the exact failure, and return
  to the user. Do not substitute a broader grant.
- If the sandboxed precondition check in Step 2 finds `/usr/local/libexec/docker/cli-plugins`
  listable, stop this task and return to the user: the integration image then cannot prove that
  the links, not a readable system directory, make compose and buildx available.
- If Compose sends a request the proxy denies and the fix would widen the Docker request policy
  (for example accepting a new body field such as `CheckDuplicate`), stop, report the exact
  denial, and return to the user. Fixes that only fit an existing route to what Compose sends
  are in scope and belong in Task 01's file with unit tests first.

- [ ] **Step 1: Change the integration image**

Replace lines 23-27 of `test/integration/Dockerfile`:

```dockerfile
# buildx runs on the host side (the plugin writes the buildx builder definition) and inside
# sandboxed turns (`docker buildx build`, `docker compose build`). The plugins stay only in
# `/usr/local/libexec/docker/cli-plugins`, which the nono profile does not grant the sandbox, so
# sandboxed compose and buildx work only through the per-agent Docker client configuration
# directory's links to them.
COPY --from=docker:29-cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins
```

(The build-time `docker buildx version` / `docker compose version` checks at lines 107-108 run
outside the sandbox, where the CLI's default Linux plugin directory includes `libexec`.)

- [ ] **Step 2: Update the docker-access environment check and add link integrity**

In `test/integration/scenarios/docker-access.ts`, inside `assertDockerRunSucceeds`, replace the
statements from `assertSuccess(calls.printDockerEnvironment);` (line 83) through the closing
`);` of the final `assert.equal` (line 99); keep the function's closing `}` (line 100). The
replacement is:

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

In `scenarioDockerAccess`, after `await assertDockerRunSucceeds(environment, agent);` (line 46),
add:

```ts
    await assertComposePluginLinkIsReadOnly(environment, agent);
```

Add this helper after `assertDockerRunSucceeds` (after line 100):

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

Update the `scenarioDockerAccess` JSDoc (lines 23-29) first sentence to mention the plugin-link
check: replace "a legacy-builder `FROM scratch` build succeeds;" with "a legacy-builder
`FROM scratch` build succeeds; the host's Docker CLI plugin directory is unreadable and its
compose Docker CLI plugin link cannot be used to write the host binary;".

- [ ] **Step 3: Add the docker-compose scenario**

Create `test/integration/scenarios/docker-compose.ts`:

```ts
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor } from "../support/commands.ts";
import { assertDockerRefused } from "../support/docker-refusal.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE, uniqueName } from "../support/fixture-worktree.ts";
import { hostDocker, hostDockerHas } from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

// Integration scenario proving a sandboxed agent can run a Docker Compose project whose objects
// stay inside its Docker daemon proxy, and that a file-backed secret stays refused.

/** The project, files, and host object names of one scenario run. */
interface ComposeProject {
  readonly project: string;
  readonly directory: string;
  readonly composeFile: string;
  readonly secretComposeFile: string;
  readonly token: string;
  readonly dbContainer: string;
  readonly appContainer: string;
  readonly network: string;
  readonly volume: string;
}

/**
 * A sandboxed agent writes a Compose project with no host paths — an `alpine:3.20` service with
 * a named volume and a healthcheck, and a second service that waits for it healthy and
 * publishes a port — and runs `up -d --wait`, `ps`, `port`, `logs`, and
 * `down --volumes --remove-orphans` through its Docker daemon proxy, after which the host
 * daemon has none of the project's containers, network, or volume. A second project with a
 * file-backed `secrets:` entry fails with the host bind mount refusal. Runs on its own agent
 * and archives it.
 */
export async function scenarioDockerCompose(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const agent = await createAgent(environment, "docker-compose", "docker compose integration");
  const project = uniqueName("nono-paseo-compose");
  const names: ComposeProject = {
    project,
    directory: `${WORKTREE}/compose/app`,
    composeFile: `${WORKTREE}/compose/app/compose.yaml`,
    secretComposeFile: `${WORKTREE}/compose/app/compose-secrets.yaml`,
    token: uniqueName("compose"),
    dbContainer: `${project}-db-1`,
    appContainer: `${project}-app-1`,
    network: `${project}_default`,
    volume: `${project}_data`,
  };
  let archived = false;
  try {
    await assertComposeLifecycle(environment, agent, names);
    t.diagnostic(`compose project ${project} came up and went down inside the sandbox`);
    await assertFileBackedSecretRefused(environment, agent, names);
    await archiveAgent(environment, agent.id);
    archived = true;
  } finally {
    if (!archived) await archiveAgent(environment, agent.id).catch(() => undefined);
    await hostDocker(["rm", "-f", names.dbContainer, names.appContainer]).catch(() => undefined);
    await hostDocker(["network", "rm", names.network]).catch(() => undefined);
    await hostDocker(["volume", "rm", "-f", names.volume]).catch(() => undefined);
  }
}

async function assertComposeLifecycle(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: ComposeProject,
): Promise<void> {
  const lines = [
    "services:",
    "  db:",
    "    image: alpine:3.20",
    `    command: ["sh", "-c", "echo db-${names.token}; sleep 600"]`,
    "    volumes:",
    "      - data:/data",
    "    healthcheck:",
    '      test: ["CMD", "true"]',
    "      interval: 2s",
    "      timeout: 2s",
    "      retries: 10",
    "  app:",
    "    image: alpine:3.20",
    '    command: ["sleep", "600"]',
    "    depends_on:",
    "      db:",
    "        condition: service_healthy",
    "    ports:",
    '      - "127.0.0.1:0:8080"',
    "volumes:",
    "  data:",
  ];
  const written = await runScriptedTurn(environment, agent, uniqueName("composewrite"), {
    writeComposeFile: `mkdir -p ${names.directory} && printf '%b' '${lines.join("\\n")}\\n' > ${names.composeFile}`,
  });
  assertSuccess(written.writeComposeFile);

  const up = await runScriptedTurn(environment, agent, uniqueName("composeup"), {
    upProject: `docker compose -p ${names.project} -f ${names.composeFile} up -d --wait --wait-timeout 60`,
  });
  assertSuccess(up.upProject);
  assert.equal(
    await hostDockerHas("container", names.dbContainer),
    true,
    `the host daemon has the compose db container ${names.dbContainer}`,
  );
  assert.equal(
    await hostDockerHas("container", names.appContainer),
    true,
    `the host daemon has the compose app container ${names.appContainer}`,
  );
  assert.equal(
    await hostDockerHas("network", names.network),
    true,
    `the host daemon has the compose project network ${names.network}`,
  );
  assert.equal(
    await hostDockerHas("volume", names.volume),
    true,
    `the host daemon has the compose named volume ${names.volume}`,
  );

  const calls = await runScriptedTurn(environment, agent, uniqueName("composeobserve"), {
    listRunning: `docker compose -p ${names.project} -f ${names.composeFile} ps --status running`,
    showPort: `docker compose -p ${names.project} -f ${names.composeFile} port app 8080`,
    readLogs: `docker compose -p ${names.project} -f ${names.composeFile} logs db`,
  });
  assertSuccess(calls.listRunning);
  assert.ok(
    calls.listRunning.output.includes(names.dbContainer),
    `expected the running list to name ${names.dbContainer}: ${calls.listRunning.output}`,
  );
  assert.ok(
    calls.listRunning.output.includes(names.appContainer),
    `expected the running list to name ${names.appContainer}: ${calls.listRunning.output}`,
  );
  assertSuccess(calls.showPort);
  assert.match(calls.showPort.output, /127\.0\.0\.1:\d+/, calls.showPort.output);
  assertSuccess(calls.readLogs);
  assert.ok(
    calls.readLogs.output.includes(`db-${names.token}`),
    `expected the db logs to contain its start line: ${calls.readLogs.output}`,
  );

  const down = await runScriptedTurn(environment, agent, uniqueName("composedown"), {
    downProject: `docker compose -p ${names.project} -f ${names.composeFile} down --volumes --remove-orphans`,
  });
  assertSuccess(down.downProject);
  await waitFor(
    "the compose project's db container to be removed",
    async () => !(await hostDockerHas("container", names.dbContainer)),
  );
  await waitFor(
    "the compose project's app container to be removed",
    async () => !(await hostDockerHas("container", names.appContainer)),
  );
  await waitFor(
    "the compose project network to be removed",
    async () => !(await hostDockerHas("network", names.network)),
  );
  await waitFor(
    "the compose project volume to be removed",
    async () => !(await hostDockerHas("volume", names.volume)),
  );
}

async function assertFileBackedSecretRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: ComposeProject,
): Promise<void> {
  const lines = [
    "services:",
    "  app:",
    "    image: alpine:3.20",
    "    secrets:",
    "      - app_secret",
    "secrets:",
    "  app_secret:",
    "    file: ./secret.txt",
  ];
  const calls = await runScriptedTurn(environment, agent, uniqueName("composesecret"), {
    writeSecretProject: `printf '%b' 'secret-token\\n' > ${names.directory}/secret.txt && printf '%b' '${lines.join("\\n")}\\n' > ${names.secretComposeFile}`,
    upSecretProject: `docker compose -p ${names.project}-secrets -f ${names.secretComposeFile} up -d`,
  });
  assertSuccess(calls.writeSecretProject);
  assertDockerRefused(
    calls.upSecretProject,
    "a Docker Compose project with a file-backed secret",
    /nono-paseo: host bind mount "[^"]+" is not allowed/,
  );
}
```

Register it in `test/integration/profile-application.test.ts`: add the import after the
`docker-builds` import (line 11):

```ts
import { scenarioDockerCompose } from "./scenarios/docker-compose.ts";
```

and add this step after the `scenarioDockerBuilds` step (lines 71-73):

```ts
  await runStep(t, "a sandboxed agent runs a Docker Compose project through its Docker daemon proxy", () =>
    scenarioDockerCompose(t, environment),
  );
```

- [ ] **Step 4: Update the documentation**

`docs/ARCHITECTURE.md` — in the ownership list (lines 19-20), replace "creating, starting,
idling, and removing each agent's Docker builder and writing its buildx builder definition."
with "creating, starting, idling, and removing each agent's Docker builder, writing its buildx
builder definition, and preparing its Docker client configuration directory."

`docs/TESTING.md` — replace the first sentence of line 21 ("The integration image carries the
Docker CLI with its buildx and compose plugins, and the daemon runs with") with:

```text
The integration image carries the Docker CLI with its buildx and compose plugins only in
`/usr/local/libexec/docker/cli-plugins`, which the sandbox cannot read, so sandboxed
`docker compose` and `docker buildx` work only through the links in each agent's Docker client
configuration directory, and the daemon runs with
```

(Keep the rest of that paragraph unchanged.)

`docs/features/docker-access.md` — replace the buildx bullet (lines 19-27) with:

```markdown
- Image builds use BuildKit through the agent's own Docker builder: a rootless `moby/buildkit`
  container the plugin creates on the agent's behalf, which is one of the agent's Docker objects.
  buildx reaches it with a per-agent buildx configuration (`BUILDX_CONFIG`, `BUILDX_BUILDER=
  nono-paseo`) and an exec into that container. The daemon's own BuildKit (`/grpc`, `/session`)
  stays refused. The Docker builder is created and started when buildx inspects it or when the
  agent lists containers, stopped after 15 minutes without an exec connection, and removed on
  archive.
- Every launch gets a Docker client configuration directory (`docker-config/` beside `buildx/`),
  recreated read-write at each opening, removed on archive, and named by `DOCKER_CONFIG`
  independently of the buildx builder definition (without it the launch keeps
  `DOCKER_BUILDKIT=0` and no buildx variables). At launch the plugin asks the host's Docker CLI which Docker CLI plugins it has and
  links exactly `compose` and `buildx` into `cli-plugins/` at their real paths, each with a
  read-only single-file grant; no other plugin and nothing under the host's `~/.docker` is
  exposed, and host-side Docker CLI runs never use a per-agent `DOCKER_CONFIG`. A failed listing
  skips the affected links with a warning and never refuses the launch. Inspecting or removing a
  volume that does not exist answers 404 `no such volume`, so Compose can create named volumes.
- Supported Compose lifecycle for projects built only from the agent's Docker objects:
  `up -d --wait`, `ps`, `port`, `logs`, `build`, and `down --volumes --remove-orphans`. Host bind
  mounts (including file-backed `secrets:` and `configs:`), privileged containers, and the other
  refusals above still apply.
```

In "Main Packages and Entry Points", after the `docker-builder/` bullet (lines 50-52), add:

```markdown
- `src/runtime-security/docker-access/docker-client-configuration.ts` — prepares each agent's
  Docker client configuration directory and its compose/buildx Docker CLI plugin links.
- `src/runtime-security/docker-access/docker-cli-plugins.ts` — lists the host CLI's Docker CLI
  plugins through `docker info` and selects compose and buildx.
```

In "Non-obvious Decisions", after the ADR 0004 bullet (lines 63-69), add:

```markdown
- [ADR 0007](../adr/0007-docker-cli-plugins-through-per-agent-client-configuration.md) — expose
  the host's compose and buildx Docker CLI plugins through per-agent Docker client configuration
  directories instead of granting `~/.docker/cli-plugins` or plugin directories, so plugin
  discovery follows the host CLI's own resolution on every layout (Docker Desktop, Homebrew,
  Linux system directories).
```

- [ ] **Step 5: Run the full gate**

Run in order (see `docs/TESTING.md`):

```bash
pnpm run format
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
```

Expected: every command succeeds.

Then run:

```bash
pnpm test:integration
```

Expected: PASS. In particular the `docker-access` step now sees `DOCKER_CONFIG` as the
`docker-config` directory distinct from `BUILDX_CONFIG`; the link-integrity check finds both
writes refused with the host binary unchanged; `docker builds` still passes its compose `build`
and buildx steps with plugins only in `/usr/local/libexec/docker/cli-plugins`; and the new
`docker-compose` step completes the lifecycle and leaves no project container, network, or
volume on the host daemon.

If the integration suite cannot run because Docker is unavailable on the machine, report the
exact command and exit code; do not claim the gate passed. If it fails because nono's
`--read-file` denies executing the linked binary, apply the stop condition at the top of this
task instead of changing grants.

- [ ] **Step 6: Manual macOS acceptance (conditional, not covered by CI)**

On a macOS host with Docker Desktop, start Paseo with this plugin built from the branch, open a
supported-provider sandboxed agent, and in a sandboxed turn run `docker compose version` and
`docker buildx version`, then run this scenario's compose project (same file contents as
`assertComposeLifecycle`) up and down with `docker compose … up -d --wait` and
`docker compose … down --volumes --remove-orphans`. Record the outcome in the task report,
including whether the plugin under `/Applications/Docker.app` executed through its
`--read-file` grant. If it cannot run (no Docker Desktop host available), report it as not run
with the reason; if execution is denied, apply the stop condition above.

- [ ] **Step 7: Commit**

Commit the integration and docs changes separately from any stop-condition follow-up (there is
none unless the user directs one):

```bash
git add test/integration/Dockerfile test/integration/scenarios/docker-access.ts test/integration/scenarios/docker-compose.ts test/integration/profile-application.test.ts docs/features/docker-access.md docs/ARCHITECTURE.md docs/TESTING.md
git commit -m "Prove Docker Compose through the daemon proxy in the integration suite (#40)"
```
