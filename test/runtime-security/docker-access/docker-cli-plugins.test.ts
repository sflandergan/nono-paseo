import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { discoverDockerCliPlugins } from "../../../src/runtime-security/docker-access/docker-cli-plugins.ts";
import { unixSocketPath } from "../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";

/** Selecting the compose and buildx Docker CLI plugins from the host CLI's plugin listing. */

/** Runs discovery against a fake host `docker` whose `docker info` prints `listing`. */
async function discoverFromListing(t: TestContext, listing: string) {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const bin = await mkdtemp(join(parent, "docker-cli-plugins-"));
  t.after(() => rm(bin, { recursive: true, force: true }));
  await writeFile(join(bin, "docker"), `#!/bin/sh\nprintf '%s' '${listing}'\n`, { mode: 0o755 });
  return discoverDockerCliPlugins({
    env: { PATH: bin } as NodeJS.ProcessEnv,
    daemonSocket: unixSocketPath("/var/run/docker.sock", "Docker daemon socket"),
    deadline: hookDeadlineFrom(),
  });
}

test("a listing with compose and buildx selects exactly those two Docker CLI plugins and ignores scout", async (t) => {
  const listing = JSON.stringify([
    { Name: "scout", Path: "/usr/local/lib/docker/cli-plugins/docker-scout" },
    { Name: "buildx", Path: "/usr/local/lib/docker/cli-plugins/docker-buildx" },
    { Name: "compose", Path: "/usr/local/lib/docker/cli-plugins/docker-compose" },
  ]);
  assert.deepEqual(await discoverFromListing(t, listing), [
    { name: "compose", path: "/usr/local/lib/docker/cli-plugins/docker-compose" },
    { name: "buildx", path: "/usr/local/lib/docker/cli-plugins/docker-buildx" },
  ]);
});

test("a buildx entry reported with an error is not selected", async (t) => {
  const listing = JSON.stringify([
    { Name: "compose", Path: "/plugins/docker-compose" },
    { Name: "buildx", Path: "/plugins/docker-buildx", Err: "plugin exited with status 1" },
  ]);
  assert.deepEqual(await discoverFromListing(t, listing), [
    { name: "compose", path: "/plugins/docker-compose" },
  ]);
});

test("an empty listing selects no Docker CLI plugins", async (t) => {
  assert.deepEqual(await discoverFromListing(t, ""), []);
  assert.deepEqual(await discoverFromListing(t, "  "), []);
});

test("a host listing that is not JSON is rejected", async (t) => {
  await assert.rejects(discoverFromListing(t, "compose /plugins/docker-compose"), /not JSON/);
});

test("a plugin reported with a relative path is not selected", async (t) => {
  const listing = JSON.stringify([{ Name: "compose", Path: "docker-compose" }]);
  assert.deepEqual(await discoverFromListing(t, listing), []);
});
