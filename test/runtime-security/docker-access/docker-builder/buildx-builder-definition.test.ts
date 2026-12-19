import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { agentPathKeyFor } from "../../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  buildxDirectoryFor,
  removeBuildxDirectory,
  createBuildxBuilderDefinition,
  type BuildxBuilderDefinitionRequest,
} from "../../../../src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import { unixSocketPath } from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { hookDeadlineFrom } from "../../../../src/runtime-security/hook-budget.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../../../src/runtime-security/profile-application/directory-path.ts";

/** Writing, cancelling, and removing an agent's buildx builder definition. */

const AGENT_ID = agentIdFrom("agent-1");
const RECORDING_DOCKER = `#!/bin/sh
printf '%s\\n' "$@" > "$BUILDX_CONFIG/arguments"
printf '%s' "$DOCKER_HOST" > "$BUILDX_CONFIG/docker-host"
`;
const SLEEPING_DOCKER = "#!/bin/sh\nPATH=/usr/bin:/bin\nsleep 10\n";

interface Fixture {
  readonly paseoHome: DirectoryPath;
  readonly bin: string;
}

async function createFixture(t: TestContext, dockerScript?: string): Promise<Fixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "buildx-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  await mkdir(bin);
  if (dockerScript !== undefined)
    await writeFile(join(bin, "docker"), dockerScript, { mode: 0o755 });
  const home = join(root, "home");
  await mkdir(home);
  return { paseoHome: await resolveDirectoryPath(home, "Paseo home directory"), bin };
}

function request(
  fixture: Fixture,
  overrides: Partial<BuildxBuilderDefinitionRequest> = {},
): BuildxBuilderDefinitionRequest {
  return {
    paseoHome: fixture.paseoHome,
    agentId: AGENT_ID,
    daemonSocket: unixSocketPath("/var/run/docker.sock", "Docker daemon socket"),
    env: { PATH: fixture.bin } as NodeJS.ProcessEnv,
    deadline: hookDeadlineFrom(),
    ...overrides,
  };
}

test("the buildx directory lies beside the agent's file of Docker objects under the Paseo home", async (t) => {
  const fixture = await createFixture(t);
  assert.equal(
    buildxDirectoryFor(fixture.paseoHome, AGENT_ID),
    join(fixture.paseoHome, "nono-paseo", "docker", "agents", agentPathKeyFor(AGENT_ID), "buildx"),
  );
});

test("writing the definition runs docker buildx create for the agent's Docker builder against the real daemon socket", async (t) => {
  const fixture = await createFixture(t, RECORDING_DOCKER);
  const definition = await createBuildxBuilderDefinition(request(fixture));
  const directory = buildxDirectoryFor(fixture.paseoHome, AGENT_ID);
  assert.deepEqual(definition, { directory, builderName: "nono-paseo" });
  assert.equal(
    await readFile(join(directory, "arguments"), "utf8"),
    [
      "buildx",
      "create",
      "--name",
      "nono-paseo",
      "--driver",
      "remote",
      "--driver-opt",
      "default-load=true",
      `docker-container://${dockerBuilderNameFor(AGENT_ID)}`,
      "",
    ].join("\n"),
  );
  assert.equal(
    await readFile(join(directory, "docker-host"), "utf8"),
    "unix:///var/run/docker.sock",
  );
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
});

test("writing the definition again discards whatever the agent left in the buildx directory", async (t) => {
  const fixture = await createFixture(t, RECORDING_DOCKER);
  const directory = buildxDirectoryFor(fixture.paseoHome, AGENT_ID);
  await mkdir(join(directory, "instances"), { recursive: true });
  await writeFile(join(directory, "instances", "agent-added"), "{}");
  await createBuildxBuilderDefinition(request(fixture));
  await assert.rejects(stat(join(directory, "instances", "agent-added")), { code: "ENOENT" });
});

test("a docker that fails reports its own message", async (t) => {
  const fixture = await createFixture(
    t,
    "#!/bin/sh\necho \"docker: 'buildx' is not a docker command\" >&2\nexit 1\n",
  );
  await assert.rejects(
    createBuildxBuilderDefinition(request(fixture)),
    /'buildx' is not a docker command/,
  );
});

test("a missing docker executable fails the definition", async (t) => {
  const fixture = await createFixture(t);
  await assert.rejects(createBuildxBuilderDefinition(request(fixture)), /docker/);
});

test("an aborted opening stops docker buildx create and rejects", async (t) => {
  const fixture = await createFixture(t, SLEEPING_DOCKER);
  const controller = new AbortController();
  const started = Date.now();
  const creating = createBuildxBuilderDefinition(request(fixture, { signal: controller.signal }));
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(creating);
  assert.ok(Date.now() - started < 2000, "the aborted create should stop within about 2 s");
});

test("docker buildx create that outlasts the remaining launch budget is stopped", async (t) => {
  const fixture = await createFixture(t, SLEEPING_DOCKER);
  const started = Date.now();
  await assert.rejects(
    createBuildxBuilderDefinition(request(fixture, { deadline: Date.now() + 200 })),
  );
  assert.ok(Date.now() - started < 2000, "the timed-out create should stop within about 2 s");
});

test("removing the buildx directory deletes it and tolerates one that is already gone", async (t) => {
  const fixture = await createFixture(t, RECORDING_DOCKER);
  await createBuildxBuilderDefinition(request(fixture));
  await removeBuildxDirectory(fixture.paseoHome, AGENT_ID);
  await assert.rejects(stat(buildxDirectoryFor(fixture.paseoHome, AGENT_ID)), { code: "ENOENT" });
  await removeBuildxDirectory(fixture.paseoHome, AGENT_ID);
});
