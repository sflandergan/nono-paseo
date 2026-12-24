import assert from "node:assert/strict";
import { mkdir, rename, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { dockerWorkspaceVolumeName } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts";
import { readWorkspaceDirectoryIdentity } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";
import {
  createAgentContainer,
  eventually,
  messageOf,
  send,
  startFixture,
  temporaryDirectory,
  type ProxyFixture,
  type ProxyReply,
} from "./proxy-test-support.ts";

/** Docker workspace mounts through the Docker daemon proxy, against a fake daemon. */

const VOLUME = dockerWorkspaceVolumeName(agentIdFrom("agent-1"));

async function startWorkspaceFixture(t: TestContext) {
  const fixture = await startFixture(t);
  const root = await temporaryDirectory(t, "workspace-");
  await mkdir(join(root, "workspace"));
  const workspace = await resolveDirectoryPath(join(root, "workspace"), "workspace directory");
  await fixture.resources.recordWorkspaceDirectory(
    await readWorkspaceDirectoryIdentity(workspace),
    { allowed: true, workspaceDirectory: workspace },
  );
  return { ...fixture, root, workspace };
}

function createWith(
  fixture: ProxyFixture,
  name: string,
  hostConfig: Record<string, unknown>,
): Promise<ProxyReply> {
  return send(
    fixture,
    "POST",
    `/v1.56/containers/create?name=${name}`,
    JSON.stringify({ Image: "alpine", HostConfig: hostConfig }),
  );
}

function createBinding(fixture: ProxyFixture, name: string, source: string): Promise<ProxyReply> {
  return createWith(fixture, name, { Binds: [`${source}:/data`] });
}

test("a create with a host bind mount inside the workspace directory creates the Docker workspace volume and forwards a mount of it", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  await mkdir(join(fixture.workspace, "data"));
  const reply = await createBinding(fixture, "app", `${fixture.workspace}/data`);
  assert.equal(reply.status, 201, reply.text);
  assert.deepEqual(fixture.daemon.volume(VOLUME)?.Options, {
    type: "none",
    o: "bind",
    device: fixture.workspace,
  });
  assert.deepEqual(fixture.daemon.volume(VOLUME)?.Labels, { "nono-paseo.agent": "agent-1" });
  const body = JSON.parse(fixture.daemon.forwarded.at(-1)!.body);
  assert.equal(body.HostConfig.Mounts[0].Source, VOLUME);
  assert.equal(body.HostConfig.Mounts[0].VolumeOptions.Subpath, "data");
  assert.equal(fixture.resources.dockerWorkspaceVolume()?.name, VOLUME);
});

test("a missing directory named by a host bind mount is created before the container", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  const reply = await createBinding(fixture, "app", `${fixture.workspace}/new/deep`);
  assert.equal(reply.status, 201, reply.text);
  assert.equal((await stat(join(fixture.workspace, "new", "deep"))).isDirectory(), true);
});

test("a host bind mount leading outside the workspace directory through a symlink or parent segments is refused before anything is created", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  await symlink(fixture.root, join(fixture.workspace, "out"));
  for (const source of [
    `${fixture.workspace}/out`,
    `${fixture.workspace}/out/new`,
    `${fixture.workspace}/../outside`,
  ]) {
    const reply = await createBinding(fixture, "app", source);
    assert.equal(reply.status, 403, source);
    assert.match(messageOf(reply), /resolves outside the workspace directory/);
  }
  assert.equal(fixture.daemon.volume(VOLUME), undefined);
  assert.equal(fixture.daemon.forwarded.length, 0);
  await assert.rejects(stat(join(fixture.root, "new")));
});

test("a host bind mount whose parent segments stay inside the workspace directory mounts the directory they lead to", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  await mkdir(join(fixture.workspace, "a"));
  await mkdir(join(fixture.workspace, "b"));
  const reply = await createBinding(fixture, "app", `${fixture.workspace}/a/../b`);
  assert.equal(reply.status, 201, reply.text);
  const body = JSON.parse(fixture.daemon.forwarded.at(-1)!.body);
  assert.equal(body.HostConfig.Mounts[0].VolumeOptions.Subpath, "b");
});

test("a host bind mount of a symlink that stays inside the workspace directory mounts the directory it leads to", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  await mkdir(join(fixture.workspace, "data"));
  await symlink(join(fixture.workspace, "data"), join(fixture.workspace, "link"));
  const reply = await createBinding(fixture, "app", `${fixture.workspace}/link`);
  assert.equal(reply.status, 201, reply.text);
  const body = JSON.parse(fixture.daemon.forwarded.at(-1)!.body);
  assert.equal(body.HostConfig.Mounts[0].VolumeOptions.Subpath, "data");
});

test("after the workspace directory is replaced by a symlink, create, start, restart, and docker cp are refused", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  assert.equal((await createBinding(fixture, "app", fixture.workspace)).status, 201);
  await rename(fixture.workspace, join(fixture.root, "moved"));
  await symlink(fixture.root, fixture.workspace);
  const forwardedBefore = fixture.daemon.forwarded.length;
  const replies = [
    await createBinding(fixture, "second", fixture.workspace),
    await send(fixture, "POST", "/v1.56/containers/app/start"),
    await send(fixture, "POST", "/v1.56/containers/app/restart"),
    await send(fixture, "GET", "/v1.56/containers/app/archive?path=/data"),
    await send(
      fixture,
      "PUT",
      "/v1.56/containers/app/archive?path=/data",
      "tar",
      "application/x-tar",
    ),
  ];
  for (const reply of replies) {
    assert.equal(reply.status, 403, reply.text);
    assert.match(messageOf(reply), /was moved or replaced since the agent was opened; restore/);
  }
  assert.equal(fixture.daemon.forwarded.length, forwardedBefore);
});

test("an agent opened with another workspace directory than its Docker workspace volume is bound to is refused with both paths", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  assert.equal((await createBinding(fixture, "app", fixture.workspace)).status, 201);
  await mkdir(join(fixture.root, "other"));
  const other = await resolveDirectoryPath(join(fixture.root, "other"), "workspace directory");
  await fixture.resources.recordWorkspaceDirectory(await readWorkspaceDirectoryIdentity(other), {
    allowed: true,
    workspaceDirectory: other,
  });
  const forwardedBefore = fixture.daemon.forwarded.length;
  for (const reply of [
    await createBinding(fixture, "second", other),
    await send(fixture, "POST", "/v1.56/containers/app/start"),
  ]) {
    assert.equal(reply.status, 403, reply.text);
    const message = messageOf(reply);
    assert.ok(message.includes(`opened with the workspace directory "${other}"`), message);
    assert.ok(message.includes(`volume is bound to "${fixture.workspace}"`), message);
  }
  assert.equal(fixture.daemon.forwarded.length, forwardedBefore);
});

test("a container of an agent without a Docker workspace volume starts without an identity check", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "app");
  assert.equal((await send(fixture, "POST", "/v1.56/containers/app/start")).status, 204);
});

test("a volume of the reserved name with other options is refused", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  fixture.daemon.addVolume(VOLUME, { type: "none", o: "bind", device: fixture.root });
  const reply = await createBinding(fixture, "app", fixture.workspace);
  assert.equal(reply.status, 500, reply.text);
  assert.match(messageOf(reply), /could not prepare the Docker workspace mount/);
  assert.equal(messageOf(reply).includes(VOLUME), false);
});

test("the first Docker workspace mount succeeds when the daemon rewrites the device in its volume create reply", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  fixture.daemon.rewritesDeviceInVolumeCreateReply = true;
  const reply = await createBinding(fixture, "app", fixture.workspace);
  assert.equal(reply.status, 201, reply.text);
});

test("a volume of the reserved name with other options that appears after the first lookup is refused", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  fixture.daemon.beforeVolumeCreate = () =>
    fixture.daemon.addVolume(VOLUME, { type: "none", o: "bind", device: fixture.root });
  const reply = await createBinding(fixture, "app", fixture.workspace);
  assert.equal(reply.status, 500, reply.text);
  assert.match(messageOf(reply), /exists with other options/);
  assert.equal(fixture.daemon.forwarded.length, 0);
});

test("a failed lookup of the created Docker workspace volume refuses the mount and names the workspace directory instead of the volume", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  fixture.daemon.beforeVolumeCreate = () =>
    fixture.daemon.failLookup(`/volumes/${VOLUME}`, 500, { message: `get ${VOLUME}: broken` });
  const reply = await createBinding(fixture, "app", fixture.workspace);
  assert.equal(reply.status, 500, reply.text);
  assert.equal(reply.text.includes(VOLUME), false, reply.text);
  assert.ok(
    messageOf(reply).includes(
      `looking up the created Docker workspace volume failed with status 500: get ${fixture.workspace}: broken`,
    ),
    reply.text,
  );
  assert.equal(fixture.daemon.forwarded.length, 0);
  assert.equal(fixture.resources.dockerWorkspaceVolume()?.name, VOLUME);
});

test("a failed first lookup of the Docker workspace volume names the workspace directory instead of the volume", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  fixture.daemon.failLookup(`/volumes/${VOLUME}`, 500, { message: `get ${VOLUME}: broken` });
  const reply = await createBinding(fixture, "app", fixture.workspace);
  assert.equal(reply.status, 500, reply.text);
  assert.equal(reply.text.includes(VOLUME), false, reply.text);
  assert.ok(messageOf(reply).includes(`get ${fixture.workspace}: broken`), reply.text);
});

test("the agent cannot mount, inspect, or remove its Docker workspace volume by name", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  assert.equal((await createBinding(fixture, "app", fixture.workspace)).status, 201);
  assert.equal((await createWith(fixture, "raw", { Binds: [`${VOLUME}:/x`] })).status, 403);
  assert.equal((await send(fixture, "GET", `/v1.56/volumes/${VOLUME}`)).status, 403);
  assert.equal((await send(fixture, "DELETE", `/v1.56/volumes/${VOLUME}`)).status, 403);
  assert.deepEqual(
    fixture.daemon.forwarded.filter((entry) => entry.path.includes("/volumes/")),
    [],
  );
});

test("a relabel option is dropped without SELinux and refused with SELinux or an unreadable daemon answer", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  const bind = { Binds: [`${fixture.workspace}:/w:z`] };
  assert.equal((await createWith(fixture, "plain", bind)).status, 201);
  const { HostConfig } = JSON.parse(fixture.daemon.forwarded.at(-1)!.body);
  assert.deepEqual(HostConfig.Binds, []);
  assert.deepEqual(HostConfig.Mounts, [
    {
      Type: "volume",
      Source: VOLUME,
      Target: "/w",
      ReadOnly: false,
      VolumeOptions: { NoCopy: true },
    },
  ]);
  for (const info of [{ SecurityOptions: ["name=selinux"] }, {}]) {
    fixture.daemon.info = info;
    const reply = await createWith(fixture, "labelled", bind);
    assert.equal(reply.status, 403, reply.text);
    assert.match(messageOf(reply), /SELinux relabelling is not supported/);
  }
});

function expectedHostBindMount(source: string, destination: string, readOnly: boolean) {
  return {
    Type: "bind",
    Source: source,
    Destination: destination,
    Mode: readOnly ? "ro" : "",
    RW: !readOnly,
    Propagation: "rprivate",
  };
}

async function createMounted(t: TestContext) {
  const fixture = await startWorkspaceFixture(t);
  await mkdir(join(fixture.workspace, "data"));
  const reply = await createWith(fixture, "app", {
    Binds: [`${fixture.workspace}/data:/data:ro`, `${fixture.workspace}:/w`],
  });
  assert.equal(reply.status, 201, reply.text);
  return fixture;
}

/** A container whose workspace mount the daemon reports without a `HostConfig.Mounts` entry. */
function addInherited(fixture: ProxyFixture) {
  const id = parseContainerId("e".repeat(64))!;
  fixture.daemon.addContainer("inherited", id, {
    inheritedMounts: [{ Source: VOLUME, Target: "/w" }],
  });
  return id;
}

test("inspecting a container shows each Docker workspace mount as a bind of its host path", async (t) => {
  const fixture = await createMounted(t);
  const reply = await send(fixture, "GET", "/v1.56/containers/app/json");
  const body = reply.json as Record<string, any>;
  assert.deepEqual(body["Mounts"], [
    expectedHostBindMount(`${fixture.workspace}/data`, "/data", true),
    expectedHostBindMount(fixture.workspace, "/w", false),
  ]);
  assert.deepEqual(body["HostConfig"]["Mounts"], [
    { Type: "bind", Source: `${fixture.workspace}/data`, Target: "/data", ReadOnly: true },
    { Type: "bind", Source: fixture.workspace, Target: "/w" },
  ]);
  assert.equal(reply.text.includes(VOLUME), false);
});

test("listing containers shows each Docker workspace mount of the agent's container as a bind of its host path", async (t) => {
  const fixture = await createMounted(t);
  const reply = await send(fixture, "GET", "/v1.56/containers/json?all=1");
  const row = (reply.json as Record<string, any>[]).find((entry) => entry["Names"][0] === "/app");
  assert.deepEqual(row?.["Mounts"], [
    expectedHostBindMount(`${fixture.workspace}/data`, "/data", true),
    expectedHostBindMount(fixture.workspace, "/w", false),
  ]);
  assert.equal(reply.text.includes(VOLUME), false);
});

test("a mount inherited from another container shows the workspace directory", async (t) => {
  const fixture = await createMounted(t);
  await fixture.resources.add({ kind: "container", id: addInherited(fixture) });
  const reply = await send(fixture, "GET", "/v1.56/containers/inherited/json");
  assert.deepEqual((reply.json as Record<string, any>)["Mounts"], [
    expectedHostBindMount(fixture.workspace, "/w", false),
  ]);
});

test("a start Docker refuses names the workspace directory instead of the volume", async (t) => {
  const fixture = await createMounted(t);
  fixture.daemon.startStatus = 400;
  fixture.daemon.startError = `escapes the base directory, base: /var/lib/docker/volumes/${VOLUME}/_data, subpath: data`;
  const reply = await send(fixture, "POST", "/v1.56/containers/app/start");
  assert.equal(reply.status, 400);
  assert.equal(
    messageOf(reply),
    `escapes the base directory, base: ${fixture.workspace}, subpath: data`,
  );
});

test("a wait reply and an inspect error that quote the volume name the workspace directory", async (t) => {
  const fixture = await createMounted(t);
  const quoted = `error while mounting volume '/var/lib/docker/volumes/${VOLUME}/_data'`;
  fixture.daemon.stateError = quoted;
  fixture.daemon.waitReply = { StatusCode: 128, Error: { Message: quoted } };
  const inspected = await send(fixture, "GET", "/v1.56/containers/app/json");
  assert.equal(inspected.text.includes(VOLUME), false);
  const waiting = send(fixture, "POST", "/v1.56/containers/app/wait");
  await eventually(() => fixture.daemon.heldWaits.length === 1, "the held wait");
  fixture.daemon.releaseWaits();
  const waited = await waiting;
  assert.deepEqual(waited.json, {
    StatusCode: 128,
    Error: { Message: `error while mounting volume '${fixture.workspace}'` },
  });
});
