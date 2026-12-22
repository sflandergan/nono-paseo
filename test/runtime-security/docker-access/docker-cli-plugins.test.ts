import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { discoverDockerCliPlugins } from "../../../src/runtime-security/docker-access/docker-cli-plugins.ts";
import { unixSocketPath } from "../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";

/**
 * Reporting each Docker CLI plugin's resolved file or why it is unusable from the host Docker
 * CLI's plugin listing.
 */

interface Fixture {
  readonly root: string;
  readonly bin: string;
}

async function createFixture(t: TestContext): Promise<Fixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "docker-cli-plugins-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  await mkdir(bin);
  return { root, bin };
}

async function writePlugin(fixture: Fixture, name: string): Promise<string> {
  const file = join(fixture.root, name);
  await writeFile(file, "#!/bin/sh\n", { mode: 0o755 });
  return file;
}

/** Runs discovery against a fake host `docker` whose `docker info` prints `listing`. */
async function discoverFromListing(fixture: Fixture, listing: string) {
  await writeFile(join(fixture.bin, "docker"), `#!/bin/sh\nprintf '%s' '${listing}'\n`, {
    mode: 0o755,
  });
  return discoverDockerCliPlugins({
    env: { PATH: fixture.bin } as NodeJS.ProcessEnv,
    daemonSocket: unixSocketPath("/var/run/docker.sock", "Docker daemon socket"),
    deadline: hookDeadlineFrom(),
  });
}

test("a listing with compose, buildx, and scout yields the resolved compose and buildx files in that order", async (t) => {
  const fixture = await createFixture(t);
  const compose = await writePlugin(fixture, "docker-compose");
  const buildx = await writePlugin(fixture, "docker-buildx");
  const scout = await writePlugin(fixture, "docker-scout");
  const listing = JSON.stringify([
    { Name: "scout", Path: scout },
    { Name: "buildx", Path: buildx },
    { Name: "compose", Path: compose },
  ]);
  assert.deepEqual(await discoverFromListing(fixture, listing), [
    { name: "compose", file: await realpath(compose) },
    { name: "buildx", file: await realpath(buildx) },
  ]);
});

test("a buildx entry reported with an error is unusable with docker's own error text", async (t) => {
  const fixture = await createFixture(t);
  const compose = await writePlugin(fixture, "docker-compose");
  const buildx = await writePlugin(fixture, "docker-buildx");
  const listing = JSON.stringify([
    { Name: "compose", Path: compose },
    { Name: "buildx", Path: buildx, Err: "plugin exited with status 1" },
  ]);
  assert.deepEqual(await discoverFromListing(fixture, listing), [
    { name: "compose", file: await realpath(compose) },
    {
      name: "buildx",
      unusableBecause: "the host Docker CLI reported it with an error: plugin exited with status 1",
    },
  ]);
});

test("an empty listing reports both plugins as not reported by the host Docker CLI", async (t) => {
  const fixture = await createFixture(t);
  const expected = [
    { name: "compose", unusableBecause: "the host Docker CLI did not report it" },
    { name: "buildx", unusableBecause: "the host Docker CLI did not report it" },
  ];
  assert.deepEqual(await discoverFromListing(fixture, ""), expected);
  assert.deepEqual(await discoverFromListing(fixture, "  "), expected);
});

test("a host Docker CLI plugin listing that is not JSON is rejected", async (t) => {
  const fixture = await createFixture(t);
  await assert.rejects(discoverFromListing(fixture, "compose /plugins/docker-compose"), /not JSON/);
});

test("a plugin reported with a relative path is unusable with the resolution error", async (t) => {
  const fixture = await createFixture(t);
  const listing = JSON.stringify([{ Name: "compose", Path: "docker-compose" }]);
  assert.deepEqual(await discoverFromListing(fixture, listing), [
    {
      name: "compose",
      unusableBecause:
        'The Docker CLI plugin "docker-compose" is not an absolute path. Use an absolute file path.',
    },
    { name: "buildx", unusableBecause: "the host Docker CLI did not report it" },
  ]);
});

test("a plugin whose reported file is missing is unusable with the resolution error", async (t) => {
  const fixture = await createFixture(t);
  const missing = join(fixture.root, "docker-compose");
  const listing = JSON.stringify([{ Name: "compose", Path: missing }]);
  assert.deepEqual(await discoverFromListing(fixture, listing), [
    {
      name: "compose",
      unusableBecause: `The Docker CLI plugin "${missing}" does not exist. Choose an existing file.`,
    },
    { name: "buildx", unusableBecause: "the host Docker CLI did not report it" },
  ]);
});

test("only the first listing entry for a plugin name is used", async (t) => {
  const fixture = await createFixture(t);
  const first = await writePlugin(fixture, "docker-compose");
  const second = await writePlugin(fixture, "docker-compose-other");
  const listing = JSON.stringify([
    { Name: "compose", Path: first },
    { Name: "compose", Path: second },
  ]);
  assert.deepEqual(await discoverFromListing(fixture, listing), [
    { name: "compose", file: await realpath(first) },
    { name: "buildx", unusableBecause: "the host Docker CLI did not report it" },
  ]);
});
