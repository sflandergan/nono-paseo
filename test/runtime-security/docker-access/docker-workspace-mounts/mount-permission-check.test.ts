import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { checkMountPermission } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.ts";
import type { MountPermission } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/mount-permission.ts";
import { hookDeadlineFrom } from "../../../../src/runtime-security/hook-budget.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";

/** Permission to use Docker workspace mounts, judged from a fake nono's answers. */

const FAKE_NONO = `#!/bin/sh
PATH=/usr/bin:/bin
directory=$(dirname "$0")
if [ "$1" = "why" ]; then
  printf '%s\\n' "$@" > "$directory/why-arguments"
  cat "$directory/why.json"
else
  pwd -P > "$directory/manifest-directory"
  if [ -f "$3.manifest" ]; then cat "$3.manifest"; else cat "$directory/manifest.json"; fi
fi
`;

async function createFixture(t: TestContext) {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "mount-permission-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "workspace", "sub"), { recursive: true });
  const workspace = await resolveDirectoryPath(join(root, "workspace"), "workspace directory");
  const nono = join(root, "nono");
  await writeFile(nono, FAKE_NONO, { mode: 0o755 });
  const launchWrapFor = (profile: string | null): PluginLaunchWrap => [
    nono,
    "run",
    "--silent",
    ...(profile === null ? [] : ["--profile", profile]),
    "--workdir",
    workspace,
    "--allow",
    workspace,
    "--",
  ];
  const answer = async (
    options: { why?: string; deny?: readonly string[]; manifest?: string } = {},
  ) => {
    await writeFile(
      join(root, "why.json"),
      options.why ?? '{"status":"allowed","access":"read+write"}',
    );
    const deny = (options.deny ?? []).map((path) => ({ path }));
    await writeFile(
      join(root, "manifest.json"),
      options.manifest ?? JSON.stringify({ filesystem: { deny } }),
    );
  };
  await answer();
  const check = (profile: string | null = "nolabs-ai/opencode") =>
    checkMountPermission(workspace, launchWrapFor(profile), { deadline: hookDeadlineFrom() });
  return { root, workspace, answer, check };
}

function refusalReason({ permission }: { readonly permission: MountPermission }): string {
  assert.equal(permission.allowed, false);
  return permission.allowed ? "" : permission.reason;
}

test("an agent with read-write access to its workspace directory and no denied path inside may use Docker workspace mounts", async (t) => {
  const { workspace, check } = await createFixture(t);
  const result = await check();
  assert.deepEqual(result.permission, { allowed: true, workspaceDirectory: workspace });
  assert.equal(result.identity?.realPath, workspace);
});

test("nono is asked about the workspace directory with the profile and grants the agent runs with", async (t) => {
  const { root, workspace, check } = await createFixture(t);
  await check();
  const asked = (await readFile(join(root, "why-arguments"), "utf8")).trim().split("\n");
  assert.deepEqual(asked, [
    "why",
    "--json",
    "--profile",
    "nolabs-ai/opencode",
    "--workdir",
    workspace,
    "--allow",
    workspace,
    "--path",
    workspace,
    "--op",
    "readwrite",
  ]);
  assert.equal((await readFile(join(root, "manifest-directory"), "utf8")).trim(), workspace);
});

test("a workspace path denied only by the profile the agent runs with refuses Docker workspace mounts", async (t) => {
  const { root, workspace, check } = await createFixture(t);
  const profile = join(root, "opencode-playwright.json");
  await writeFile(
    `${profile}.manifest`,
    JSON.stringify({ filesystem: { deny: [{ path: `${workspace}/.env` }] } }),
  );

  assert.match(refusalReason(await check(profile)), /denies ".*\.env"/);
});

test("an agent launched without a nono profile may not use Docker workspace mounts", async (t) => {
  const { check } = await createFixture(t);

  assert.match(refusalReason(await check(null)), /the agent launch has no nono profile/);
});

test("an agent with read-only access to its workspace directory may not use Docker workspace mounts", async (t) => {
  const { answer, check } = await createFixture(t);
  await answer({
    why: '{"status":"denied","reason":"insufficient_access","matching_capability":{"access":"read"}}',
  });
  assert.match(refusalReason(await check()), /grants read access .* read\+write is needed/);
});

test("a denied path inside the workspace directory refuses Docker workspace mounts and names the path", async (t) => {
  const { workspace, answer, check } = await createFixture(t);
  await answer({ deny: [`${workspace}/.env`] });
  assert.match(refusalReason(await check()), /denies ".*\.env"/);
});

test("a denied symlink that points into the workspace directory refuses Docker workspace mounts", async (t) => {
  const { root, workspace, answer, check } = await createFixture(t);
  await symlink(join(workspace, "sub"), join(root, "link-into-workspace"));
  await answer({ deny: [join(root, "link-into-workspace")] });
  assert.match(refusalReason(await check()), /denies ".*link-into-workspace"/);
});

test("a denied path outside the workspace directory still allows Docker workspace mounts", async (t) => {
  const { root, answer, check } = await createFixture(t);
  await answer({ deny: [join(root, "outside"), join(root, "workspace-secrets")] });
  assert.equal((await check()).permission.allowed, true);
});

test("a denied pattern that starts inside or above the workspace directory refuses Docker workspace mounts", async (t) => {
  const { root, workspace, answer, check } = await createFixture(t);
  for (const pattern of [`${workspace}/keys-*`, `${root}/**/*.pem`, `${root}/work*`]) {
    await answer({ deny: [pattern] });
    assert.equal((await check()).permission.allowed, false, pattern);
  }
});

test("a denied pattern in a sibling directory still allows Docker workspace mounts", async (t) => {
  const { root, answer, check } = await createFixture(t);
  await answer({ deny: [`${root}/workspace-secrets/*.pem`] });
  assert.equal((await check()).permission.allowed, true);
});

test("a denied path whose symlinks cannot be followed refuses Docker workspace mounts and names the path", async (t) => {
  const { root, answer, check } = await createFixture(t);
  await symlink(join(root, "loop"), join(root, "loop"));
  await answer({ deny: [join(root, "loop")] });
  assert.match(refusalReason(await check()), /denied path ".*loop" cannot be resolved/);
});

test("a denied path below a file, where nothing can exist, still allows Docker workspace mounts", async (t) => {
  const { root, answer, check } = await createFixture(t);
  await answer({ deny: [join(root, "nono", "below-a-file")] });
  assert.equal((await check()).permission.allowed, true);
});

test("nono output that cannot be understood refuses Docker workspace mounts", async (t) => {
  const { answer, check } = await createFixture(t);
  for (const options of [
    { why: "not JSON" },
    { why: '{"status":"maybe"}' },
    { why: '{"status":"allowed"}' },
    { why: '{"status":"allowed","access":"everything"}' },
    { manifest: '{"filesystem":{}}' },
    { manifest: '{"filesystem":{"deny":[{}]}}' },
  ]) {
    await answer(options);
    assert.match(refusalReason(await check()), /could not be determined/, JSON.stringify(options));
  }
});

test("a failing nono command refuses Docker workspace mounts", async (t) => {
  const { root, check } = await createFixture(t);
  await writeFile(join(root, "nono"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  assert.match(refusalReason(await check()), /could not be determined/);
});
