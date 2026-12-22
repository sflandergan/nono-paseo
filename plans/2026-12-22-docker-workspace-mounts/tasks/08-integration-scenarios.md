# Task 8: Integration scenarios for Docker workspace mounts

**Objective:** Prove Docker workspace mounts on Linux with real Paseo, nono, OpenCode, and Docker.

**Dependencies:** Tasks 1–7.

**Consumes (behaviour):** the refusal `nono-paseo: host bind mount "<source>" is not allowed: it resolves outside the workspace directory "<directory>"`, and the Docker workspace volume name `nono-paseo-<first 16 hex digits of sha256(agent id)>-workspace`.

**Context:** The suite's Paseo daemon runs in a container but uses the host's Docker daemon, which opens mount sources on the host. The mount scenarios therefore need a workspace directory at the same path on the Docker host and in that container, writable by the fixture user. The existing fixture worktree `/work/worktrees/agent` exists only inside the container.

**Files:**
- Modify: `test/integration/support/container.ts`, `support/agents.ts`
- Create: `test/integration/scenarios/docker-workspace-mounts.ts`
- Modify: `test/integration/scenarios/docker-compose.ts`, `test/integration/profile-application.test.ts`

- [ ] **Step 1: Share a workspace directory with the host**

In `support/container.ts`, add the imports:

```ts
import { chmod, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { hostDocker } from "./host-docker.ts";
```

Add to `ContainerHandle`:

```ts
  /** A directory at the same path on the Docker host and in the Paseo container. */
  readonly mountsDirectory: string;
```

In `startContainer`, before `configureContainer`:

```ts
  const mountsDirectory = await createSharedDirectory();
```

pass it to `configureContainer(image, logs, socketPath, socketGroup, mountsDirectory)`, add to the `t.after` callback after `container.stop()`:

```ts
    await removeSharedDirectory(mountsDirectory);
```

and return `{ container, logs, mountsDirectory }`. Add the parameter `mountsDirectory: string` to `configureContainer` and replace its `withBindMounts` call:

```ts
    .withBindMounts([
      { source: socketPath, target: "/var/run/docker.sock", mode: "rw" },
      { source: mountsDirectory, target: mountsDirectory, mode: "rw" },
    ])
```

Add:

```ts
async function createSharedDirectory(): Promise<string> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const directory = await realpath(await mkdtemp(join(parent, "mounts-")));
  // The container's fixture user has another uid than the user running the suite.
  await chmod(directory, 0o777);
  return directory;
}

/** Containers write root-owned files, so a container empties the directory before its removal. */
async function removeSharedDirectory(directory: string): Promise<void> {
  await hostDocker([
    "run",
    "--rm",
    "-v",
    `${directory}:/shared`,
    "alpine:3.20",
    "find",
    "/shared",
    "-mindepth",
    "1",
    "-delete",
  ]).catch(() => undefined);
  await rm(directory, { recursive: true, force: true });
}
```

In `support/agents.ts`, give `createAgent` a fourth parameter `cwd: string = WORKTREE` and pass `cwd` to `agents.create`.

- [ ] **Step 2: Write the scenario**

`scenarios/docker-workspace-mounts.ts`:

```ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { execInContainer, waitFor } from "../support/commands.ts";
import { assertDockerRefused } from "../support/docker-refusal.ts";
import type { Environment } from "../support/environment.ts";
import { uniqueName } from "../support/fixture-worktree.ts";
import { hostDocker, hostDockerHas } from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

// Integration scenario proving a sandboxed agent mounts its workspace directory into containers
// and reaches no other host path that way.

/**
 * In a workspace shared with the Docker host, the agent reads and writes files through bind
 * mounts, is refused an outside symlink, a swapped subpath, and device creation, creates at an old
 * API version, and runs a Compose project with a mounted directory and a file secret. Archiving
 * removes the Docker workspace volume and keeps the files. Runs on its own agent and archives it.
 */
export async function scenarioDockerWorkspaceMounts(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const directory = environment.mountsDirectory;
  const prepared = await execInContainer(environment.container, [
    "cp",
    "/fixtures/opencode.json",
    `${directory}/opencode.json`,
  ]);
  assert.equal(prepared.exitCode, 0, prepared.stderr);
  await environment.client.workspaces.open(directory);
  const agent = await createAgent(
    environment,
    "docker-mounts",
    "docker workspace mounts integration",
    directory,
  );
  const volume = dockerWorkspaceVolumeNameOf(agent.id);
  const container = uniqueName("nono-paseo-swap");
  const project = uniqueName("mounts");
  let archived = false;
  try {
    await assertBindReadsAndWrites(environment, agent, directory);
    await assertEscapesRefused(environment, agent, directory);
    await assertSwappedSubpathRefused(environment, agent, directory, container);
    await assertComposeMountsDirectoryAndSecret(environment, agent, directory, project);
    assert.equal(await hostDockerHas("volume", volume), true, `expected the volume ${volume}`);
    await archiveAgent(environment, agent.id);
    archived = true;
    await waitFor(
      "the Docker workspace volume to be removed",
      async () => !(await hostDockerHas("volume", volume)),
    );
    const kept = await execInContainer(environment.container, ["cat", `${directory}/output.txt`]);
    assert.equal(kept.exitCode, 0, "archiving must keep the workspace files");
    t.diagnostic(`Docker workspace mounts proved in ${directory}`);
  } finally {
    if (!archived) await archiveAgent(environment, agent.id).catch(() => undefined);
    await hostDocker(["rm", "-f", container, `${project}-app-1`]).catch(() => undefined);
    await hostDocker(["network", "rm", `${project}_default`]).catch(() => undefined);
    await hostDocker(["volume", "rm", "-f", volume]).catch(() => undefined);
  }
}

function dockerWorkspaceVolumeNameOf(agentId: string): string {
  const key = createHash("sha256").update(agentId, "utf8").digest("hex").slice(0, 16);
  return `nono-paseo-${key}-workspace`;
}

async function assertBindReadsAndWrites(
  environment: Environment,
  agent: PaseoAgentHandle,
  directory: string,
): Promise<void> {
  const token = uniqueName("bind");
  const run = `docker run --rm -v ${directory}:/w`;
  const calls = await runScriptedTurn(environment, agent, uniqueName("mountrw"), {
    writeInput: `echo ${token} > ${directory}/input.txt`,
    readAndWrite: `${run} alpine:3.20 sh -c 'cat /w/input.txt && cp /w/input.txt /w/output.txt'`,
    readOutput: `cat ${directory}/output.txt`,
    writeReadOnly: `${run}:ro alpine:3.20 sh -c 'echo x > /w/refused'`,
    // A subdirectory needs a volume subpath, which Docker refuses below API 1.45.
    oldApiVersion: `mkdir ${directory}/old && cp ${directory}/input.txt ${directory}/old/ && DOCKER_API_VERSION=1.44 docker run --rm -v ${directory}/old:/w alpine:3.20 cat /w/input.txt`,
    createDevice: `${run} alpine:3.20 mknod /w/device b 8 0`,
  });
  for (const call of [calls.readAndWrite, calls.readOutput, calls.oldApiVersion]) {
    assertSuccess(call);
    assert.ok(call.output.includes(token), call.output);
  }
  assert.notEqual(calls.writeReadOnly.exitCode, 0, calls.writeReadOnly.output);
  assert.match(calls.writeReadOnly.output, /Read-only file system/);
  assert.notEqual(calls.createDevice.exitCode, 0, calls.createDevice.output);
  assert.match(calls.createDevice.output, /Operation not permitted/);
}

async function assertEscapesRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  directory: string,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("mountescape"), {
    linkOutside: `ln -s /home/paseo ${directory}/outside`,
    mountLink: `docker run --rm -v ${directory}/outside:/x alpine:3.20 true`,
  });
  assertSuccess(calls.linkOutside);
  assertDockerRefused(
    calls.mountLink,
    "a symlink that leads outside the workspace directory",
    /nono-paseo: host bind mount "[^"]+\/outside" is not allowed: it resolves outside the workspace directory/,
  );
}

async function assertSwappedSubpathRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  directory: string,
  container: string,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("mountswap"), {
    createContainer: `mkdir ${directory}/swap && docker create --name ${container} -v ${directory}/swap:/x alpine:3.20 true`,
    inspectMounts: `docker inspect ${container} --format '{{json .Mounts}} {{json .HostConfig.Mounts}}'`,
    swapAndStart: `find ${directory}/swap -maxdepth 0 -empty -delete && ln -s /etc ${directory}/swap && docker start ${container}`,
  });
  assertSuccess(calls.createContainer);
  assertSuccess(calls.inspectMounts);
  assert.ok(calls.inspectMounts.output.includes(`"Source":"${directory}/swap"`));
  assert.equal(calls.inspectMounts.output.includes("-workspace"), false);
  assert.notEqual(calls.swapAndStart.exitCode, 0, calls.swapAndStart.output);
  assert.match(calls.swapAndStart.output, /escapes the base directory/);
  assert.equal(calls.swapAndStart.output.includes("/var/lib/docker"), false);
  assert.equal(calls.swapAndStart.output.includes("-workspace"), false);
}

async function assertComposeMountsDirectoryAndSecret(
  environment: Environment,
  agent: PaseoAgentHandle,
  directory: string,
  project: string,
): Promise<void> {
  const compose = `${directory}/compose`;
  const token = uniqueName("composemount");
  const lines = [
    "services:",
    "  app:",
    "    image: alpine:3.20",
    '    command: ["sleep", "600"]',
    "    volumes:",
    "      - ./data:/data",
    "    secrets:",
    "      - app_secret",
    "secrets:",
    "  app_secret:",
    "    file: ./secret.txt",
  ];
  const command = `docker compose -p ${project} -f ${compose}/compose.yaml`;
  const calls = await runScriptedTurn(environment, agent, uniqueName("mountcompose"), {
    writeProject: `mkdir -p ${compose}/data && echo data-${token} > ${compose}/data/file.txt && echo secret-${token} > ${compose}/secret.txt && printf '%b' '${lines.join("\\n")}\\n' > ${compose}/compose.yaml`,
    up: `${command} up -d`,
    read: `${command} exec -T app cat /data/file.txt /run/secrets/app_secret`,
    down: `${command} down`,
  });
  assertSuccess(calls.writeProject);
  assertSuccess(calls.up);
  assertSuccess(calls.read);
  assert.ok(calls.read.output.includes(`data-${token}`), calls.read.output);
  assert.ok(calls.read.output.includes(`secret-${token}`), calls.read.output);
  assertSuccess(calls.down);
}
```

- [ ] **Step 3: Update the existing Compose refusal and register the scenario**

In `scenarios/docker-compose.ts`, rename `assertFileBackedSecretRefused` to `assertOutsideSecretRefused` (both uses), change `"    file: ./secret.txt",` to `"    file: /etc/hostname",`, change the `writeSecretProject` command to:

```ts
    writeSecretProject: `printf '%b' '${lines.join("\\n")}\\n' > ${names.secretComposeFile}`,
```

change the assertion's label and pattern to:

```ts
    "a Docker Compose project with a secret file outside the workspace directory",
    /nono-paseo: host bind mount "\/etc\/hostname" is not allowed: it resolves outside the workspace directory/,
```

and in the file and function comments replace "that a file-backed secret stays refused" / "fails with the host bind mount refusal" with wording about a secret file outside the workspace directory.

In `profile-application.test.ts`, import `scenarioDockerWorkspaceMounts` and add after the Compose step:

```ts
  await runStep(t, "a sandboxed agent mounts its workspace directory into containers", () =>
    scenarioDockerWorkspaceMounts(t, environment),
  );
```

- [ ] **Step 4: Run the suite**

Run: `pnpm run typecheck && pnpm build && pnpm test:integration`
Expected: PASS. It needs a Docker daemon and outbound network. Report a missing prerequisite as unavailable with the command and exit code, never as a pass.

- [ ] **Step 5: Commit**

```bash
pnpm run format
git add test/integration
git commit -m "Prove Docker workspace mounts in the integration suite (#24)"
```
