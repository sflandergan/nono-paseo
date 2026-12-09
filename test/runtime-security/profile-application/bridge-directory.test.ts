import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveGeneratedOpenCodeRuntimeDirectory } from "../../../src/runtime-security/profile-application/bridge-directory.ts";
import { withPluginEnvironment } from "./plugin-environment.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

interface RuntimeDirectoryFixture {
  readonly root: string;
  cleanup(): Promise<void>;
}

async function createFixture(): Promise<RuntimeDirectoryFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "generated-runtime-"));
  return {
    root,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function createGeneratedRuntimeLayout(paseoHome: string): Promise<string> {
  const generatedRuntimeDirectory = join(paseoHome, "runtime", "opencode");
  await mkdir(generatedRuntimeDirectory, { recursive: true });
  return generatedRuntimeDirectory;
}

function assertRejection(error: unknown, patterns: readonly RegExp[]): boolean {
  assert.ok(error instanceof Error);
  for (const pattern of patterns) {
    assert.match(error.message, pattern);
  }
  return true;
}

async function assertPathMissing(path: string): Promise<void> {
  await assert.rejects(stat(path), (error: unknown) => {
    assert.ok(isMissingPathError(error));
    return true;
  });
}

function isMissingPathError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

test("an absolute custom Paseo home resolves its existing generated runtime directory", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "Paseo Home $draft; & cache");
    const generatedRuntimeDirectory = await createGeneratedRuntimeLayout(paseoHome);

    const resolved = await withPluginEnvironment(
      { PASEO_HOME: paseoHome },
      resolveGeneratedOpenCodeRuntimeDirectory,
    );

    assert.equal(resolved, join(await realpath(paseoHome), "runtime", "opencode"));
    assert.equal(resolved, await realpath(generatedRuntimeDirectory));
  } finally {
    await fixture.cleanup();
  }
});

test("a symlinked Paseo home resolves the generated runtime directory under the canonical home", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "real home");
    await createGeneratedRuntimeLayout(paseoHome);
    const paseoHomeLink = join(fixture.root, "paseo-home-link");
    await symlink(paseoHome, paseoHomeLink);

    const resolved = await withPluginEnvironment(
      { PASEO_HOME: paseoHomeLink },
      resolveGeneratedOpenCodeRuntimeDirectory,
    );

    assert.equal(resolved, join(await realpath(paseoHome), "runtime", "opencode"));
  } finally {
    await fixture.cleanup();
  }
});

test("a missing Paseo home environment prevents generated runtime directory resolution", async () => {
  const fixture = await createFixture();
  try {
    await withPluginEnvironment({ PASEO_HOME: undefined }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/PASEO_HOME/, /not set/i, /standard launcher/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an empty Paseo home environment prevents generated runtime directory resolution", async () => {
  const fixture = await createFixture();
  try {
    await withPluginEnvironment({ PASEO_HOME: "" }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/PASEO_HOME/, /not set/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a relative Paseo home prevents generated runtime directory resolution", async () => {
  const fixture = await createFixture();
  try {
    await withPluginEnvironment({ PASEO_HOME: join("relative", "paseo-home") }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/Paseo home directory/i, /not an absolute path/i, /relative paths/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a tilde Paseo home prevents generated runtime directory resolution", async () => {
  const fixture = await createFixture();
  try {
    await withPluginEnvironment({ PASEO_HOME: join("~", "paseo-home") }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/Paseo home directory/i, /not an absolute path/i, /tilde/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a missing Paseo home directory is rejected without creating it", async () => {
  const fixture = await createFixture();
  const paseoHome = join(fixture.root, "missing-home");
  try {
    await withPluginEnvironment({ PASEO_HOME: paseoHome }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/Paseo home directory/i, /does not exist/i, /standard launcher/i]),
      );
    });
    await assertPathMissing(paseoHome);
  } finally {
    await fixture.cleanup();
  }
});

test("a file in place of the Paseo home directory is rejected", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "paseo-home-file");
    await writeFile(paseoHome, "not a directory");

    await withPluginEnvironment({ PASEO_HOME: paseoHome }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/Paseo home directory/i, /not a directory/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an unresolvable Paseo home directory is rejected", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "paseo-home-loop");
    await symlink(paseoHome, paseoHome);

    await withPluginEnvironment({ PASEO_HOME: paseoHome }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/Paseo home directory/i, /cannot be resolved/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a missing generated runtime directory is rejected without creating it", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "paseo-home");
    await mkdir(join(paseoHome, "runtime"), { recursive: true });
    const generatedRuntimeDirectory = join(paseoHome, "runtime", "opencode");

    await withPluginEnvironment({ PASEO_HOME: paseoHome }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [
          /generated OpenCode runtime directory/i,
          /does not exist/i,
          /repair the generated runtime layout/i,
        ]),
      );
    });
    await assertPathMissing(generatedRuntimeDirectory);
  } finally {
    await fixture.cleanup();
  }
});

test("a file in place of the generated runtime directory is rejected", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "paseo-home");
    await mkdir(join(paseoHome, "runtime"), { recursive: true });
    await writeFile(join(paseoHome, "runtime", "opencode"), "not a directory");

    await withPluginEnvironment({ PASEO_HOME: paseoHome }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/generated OpenCode runtime directory/i, /not a directory/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an unresolvable generated runtime directory is rejected", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "paseo-home");
    const generatedRuntimeDirectory = join(paseoHome, "runtime", "opencode");
    await mkdir(join(paseoHome, "runtime"), { recursive: true });
    await symlink(generatedRuntimeDirectory, generatedRuntimeDirectory);

    await withPluginEnvironment({ PASEO_HOME: paseoHome }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [/generated OpenCode runtime directory/i, /cannot be resolved/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a redirected runtime parent is rejected", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "paseo-home");
    const redirectedRuntime = join(fixture.root, "redirected-runtime");
    await mkdir(paseoHome, { recursive: true });
    await mkdir(join(redirectedRuntime, "opencode"), { recursive: true });
    await symlink(redirectedRuntime, join(paseoHome, "runtime"));

    await withPluginEnvironment({ PASEO_HOME: paseoHome }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [
          /generated OpenCode runtime directory/i,
          /resolves to/i,
          /remove the redirect/i,
        ]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a redirected opencode directory is rejected", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "paseo-home");
    const redirectedRuntimeDirectory = join(fixture.root, "redirected-opencode");
    await mkdir(join(paseoHome, "runtime"), { recursive: true });
    await mkdir(redirectedRuntimeDirectory, { recursive: true });
    await symlink(redirectedRuntimeDirectory, join(paseoHome, "runtime", "opencode"));

    await withPluginEnvironment({ PASEO_HOME: paseoHome }, async () => {
      await assert.rejects(resolveGeneratedOpenCodeRuntimeDirectory(), (error: unknown) =>
        assertRejection(error, [
          /generated OpenCode runtime directory/i,
          /resolves to/i,
          /remove the redirect/i,
        ]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});
