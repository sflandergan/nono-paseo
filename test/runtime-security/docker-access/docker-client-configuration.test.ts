import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  removeDockerClientConfigurationDirectory,
  setupDockerClientConfiguration,
} from "../../../src/runtime-security/docker-access/docker-client-configuration.ts";
import { unixSocketPath } from "../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";

/** Preparing, linking, and removing an agent's Docker client configuration directory. */

const AGENT_ID = agentIdFrom("agent-1");
const HOST_DOCKER_CONFIG = "/host/docker-config";

interface Fixture {
  readonly paseoHome: DirectoryPath;
  readonly bin: string;
  /**
   * Holds the one host link (compose) the fake host Docker CLI reports, standing in for Docker
   * Desktop's `~/.docker/cli-plugins` links.
   */
  readonly hostPlugins: string;
  readonly realPlugins: string;
  /** A regular file standing in for the Docker daemon socket; kept short for the socket path limit. */
  readonly socketFile: string;
  readonly dockerLog: string;
  readonly warnings: string[];
}

async function createFixture(t: TestContext): Promise<Fixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "docker-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  await mkdir(bin);
  const realPlugins = join(root, "real-plugins");
  await mkdir(realPlugins);
  await writeFile(join(realPlugins, "docker-compose"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(realPlugins, "docker-buildx"), "#!/bin/sh\n", { mode: 0o755 });
  const hostPlugins = join(root, "host-plugins");
  await mkdir(hostPlugins);
  await symlink(join(realPlugins, "docker-compose"), join(hostPlugins, "docker-compose"));
  const home = join(root, "home");
  await mkdir(home);
  const socketFile = join(root, "s");
  await writeFile(socketFile, "");
  const fixture: Fixture = {
    paseoHome: await resolveDirectoryPath(home, "Paseo home directory"),
    bin,
    hostPlugins,
    realPlugins,
    socketFile,
    dockerLog: join(root, "docker-invocation.log"),
    warnings: [],
  };
  await installDocker(fixture, listingScript(fixture, ["compose", "buildx"]));
  return fixture;
}

function listingScript(fixture: Fixture, names: readonly ("compose" | "buildx")[]): string {
  const entries = names.map((name) => {
    const path =
      name === "compose"
        ? join(fixture.hostPlugins, "docker-compose")
        : join(fixture.realPlugins, "docker-buildx");
    return `{"Name":"${name}","Path":"${path}"}`;
  });
  return [
    "#!/bin/sh",
    `printf 'DOCKER_HOST=%s\\nDOCKER_CONFIG=%s\\n' "$DOCKER_HOST" "$DOCKER_CONFIG" > "${fixture.dockerLog}"`,
    `printf '%s' '[${entries.join(",")}]'`,
    "",
  ].join("\n");
}

async function installDocker(fixture: Fixture, script: string): Promise<void> {
  await writeFile(join(fixture.bin, "docker"), script, { mode: 0o755 });
}

/** Sets up the agent's directory against the fixture; `overrides` replace the default dependencies. */
function setup(
  fixture: Fixture,
  overrides: Partial<Parameters<typeof setupDockerClientConfiguration>[1]> = {},
) {
  return setupDockerClientConfiguration(AGENT_ID, {
    logger: { warn: (message) => fixture.warnings.push(message) },
    env: { PATH: fixture.bin, DOCKER_CONFIG: HOST_DOCKER_CONFIG } as NodeJS.ProcessEnv,
    daemonSocket: {
      available: async () => unixSocketPath(fixture.socketFile, "Docker daemon socket"),
    },
    resolvePaseoHome: async () => fixture.paseoHome,
    deadline: hookDeadlineFrom(),
    ...overrides,
  });
}

function expectedDirectory(fixture: Fixture): string {
  return join(
    fixture.paseoHome,
    "nono-paseo",
    "docker",
    "agents",
    agentPathKeyFor(AGENT_ID),
    "docker-config",
  );
}

test("the prepared directory lies beside the agent's buildx directory under the Paseo home", async (t) => {
  const fixture = await createFixture(t);
  const configuration = await setup(fixture);
  assert.equal(configuration?.path, expectedDirectory(fixture));
});

test("a plugin the host Docker CLI reports through a link is linked and granted at its real file", async (t) => {
  const fixture = await createFixture(t);
  const configuration = await setup(fixture);
  assert.ok(configuration);
  assert.equal((await stat(configuration.path)).mode & 0o777, 0o700);
  const realCompose = await realpath(join(fixture.realPlugins, "docker-compose"));
  const realBuildx = await realpath(join(fixture.realPlugins, "docker-buildx"));
  const hostCompose = join(fixture.hostPlugins, "docker-compose");
  const composeLink = await readlink(join(configuration.path, "cli-plugins", "docker-compose"));
  assert.equal(composeLink, realCompose);
  assert.notEqual(composeLink, hostCompose);
  assert.equal(
    await readlink(join(configuration.path, "cli-plugins", "docker-buildx")),
    realBuildx,
  );
  assert.deepEqual(configuration.dockerCliPluginFiles, [realCompose, realBuildx]);
  assert.notEqual(configuration.dockerCliPluginFiles[0], hostCompose);
});

test("listing the host's Docker CLI plugins uses the host's own DOCKER_CONFIG and the real daemon socket", async (t) => {
  const fixture = await createFixture(t);
  await setup(fixture);
  assert.equal(
    await readFile(fixture.dockerLog, "utf8"),
    `DOCKER_HOST=unix://${await realpath(fixture.socketFile)}\nDOCKER_CONFIG=${HOST_DOCKER_CONFIG}\n`,
  );
});

test("preparing the directory again discards whatever the agent left in it", async (t) => {
  const fixture = await createFixture(t);
  const first = await setup(fixture);
  assert.ok(first);
  await writeFile(join(first.path, "agent-leftover"), "left behind");
  await setup(fixture);
  await assert.rejects(stat(join(first.path, "agent-leftover")), { code: "ENOENT" });
  assert.equal(
    await readlink(join(first.path, "cli-plugins", "docker-compose")),
    await realpath(join(fixture.realPlugins, "docker-compose")),
  );
});

test("when the host Docker CLI reports no buildx plugin, only compose is linked and a buildx warning is logged", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, listingScript(fixture, ["compose"]));
  const configuration = await setup(fixture);
  assert.ok(configuration);
  await assert.rejects(stat(join(configuration.path, "cli-plugins", "docker-buildx")), {
    code: "ENOENT",
  });
  assert.deepEqual(configuration.dockerCliPluginFiles, [
    await realpath(join(fixture.realPlugins, "docker-compose")),
  ]);
  assert.ok(
    fixture.warnings.some(
      (message) => message.startsWith("nono-paseo:") && message.includes("buildx"),
    ),
    `expected a buildx warning: ${fixture.warnings.join("\n")}`,
  );
});

test("a reported plugin whose file is missing is not linked and the warning names the resolution error", async (t) => {
  const fixture = await createFixture(t);
  const composeFile = join(fixture.hostPlugins, "docker-compose");
  const missingBuildxFile = join(fixture.hostPlugins, "missing-docker-buildx");
  const listing = JSON.stringify([
    { Name: "compose", Path: composeFile },
    { Name: "buildx", Path: missingBuildxFile },
  ]);
  await installDocker(fixture, `#!/bin/sh\nprintf '%s' '${listing}'\n`);
  const configuration = await setup(fixture);
  assert.ok(configuration);
  await assert.rejects(stat(join(configuration.path, "cli-plugins", "docker-buildx")), {
    code: "ENOENT",
  });
  assert.equal(
    await readlink(join(configuration.path, "cli-plugins", "docker-compose")),
    await realpath(join(fixture.realPlugins, "docker-compose")),
  );
  assert.ok(
    fixture.warnings.some(
      (message) => message.includes("buildx") && message.includes("does not exist"),
    ),
    `expected a buildx resolution warning: ${fixture.warnings.join("\n")}`,
  );
});

test("when the host Docker CLI plugin listing fails, the directory is created without links and a warning names compose and buildx", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, "#!/bin/sh\necho 'docker info unavailable' >&2\nexit 1\n");
  const configuration = await setup(fixture);
  assert.ok(configuration);
  await stat(configuration.path);
  assert.deepEqual(configuration.dockerCliPluginFiles, []);
  assert.ok(
    fixture.warnings.some(
      (message) =>
        message.includes("compose") &&
        message.includes("buildx") &&
        message.includes("docker info unavailable"),
    ),
    `expected a listing warning: ${fixture.warnings.join("\n")}`,
  );
});

test("a host Docker CLI plugin listing that is not JSON leaves the directory without links", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, "#!/bin/sh\nprintf 'compose /plugins/docker-compose'\n");
  const configuration = await setup(fixture);
  assert.ok(configuration);
  await stat(configuration.path);
  assert.deepEqual(configuration.dockerCliPluginFiles, []);
  assert.ok(
    fixture.warnings.some((message) => message.startsWith("nono-paseo:")),
    `expected a warning: ${fixture.warnings.join("\n")}`,
  );
});

test("a host Docker CLI plugin listing that outlasts the hook deadline is stopped and leaves the directory without links", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, "#!/bin/sh\nPATH=/usr/bin:/bin\nexec sleep 10\n");
  const started = Date.now();
  const configuration = await setup(fixture, { deadline: Date.now() + 200 });
  assert.ok(Date.now() - started < 2000, "the timed-out listing should stop within about 2 s");
  assert.ok(configuration);
  await stat(configuration.path);
  assert.deepEqual(configuration.dockerCliPluginFiles, []);
});

test("no Docker client configuration is prepared when no Docker daemon socket is available", async (t) => {
  const fixture = await createFixture(t);
  const configuration = await setup(fixture, { daemonSocket: { available: async () => null } });
  assert.equal(configuration, null);
  await assert.rejects(stat(expectedDirectory(fixture)), { code: "ENOENT" });
});

test("a directory that cannot be created yields no Docker client configuration and a warning", async (t) => {
  const fixture = await createFixture(t);
  await writeFile(join(fixture.paseoHome, "nono-paseo"), "a file where a directory must go");
  const configuration = await setup(fixture);
  assert.equal(configuration, null);
  assert.ok(
    fixture.warnings.some((message) => message.startsWith("nono-paseo:")),
    `expected a warning: ${fixture.warnings.join("\n")}`,
  );
});

test("removing the Docker client configuration directory deletes it and tolerates one that is already gone", async (t) => {
  const fixture = await createFixture(t);
  await setup(fixture);
  await removeDockerClientConfigurationDirectory(fixture.paseoHome, AGENT_ID);
  await assert.rejects(stat(expectedDirectory(fixture)), { code: "ENOENT" });
  await removeDockerClientConfigurationDirectory(fixture.paseoHome, AGENT_ID);
});
