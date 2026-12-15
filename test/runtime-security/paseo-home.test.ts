import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolvePaseoHomeDirectory } from "../../src/runtime-security/paseo-home.ts";
import { withPluginEnvironment } from "./profile-application/plugin-environment.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

interface PaseoHomeFixture {
  readonly root: string;
  cleanup(): Promise<void>;
}

async function createFixture(): Promise<PaseoHomeFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "paseo-home-"));
  return {
    root,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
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

test("a symbolic link to a directory resolves the canonical Paseo home", async () => {
  const fixture = await createFixture();
  try {
    const paseoHome = join(fixture.root, "real home");
    await mkdir(paseoHome);
    const paseoHomeLink = join(fixture.root, "paseo-home-link");
    await symlink(paseoHome, paseoHomeLink);

    const resolved = await withPluginEnvironment(
      { PASEO_HOME: paseoHomeLink },
      resolvePaseoHomeDirectory,
    );

    assert.equal(resolved, await realpath(paseoHome));
  } finally {
    await fixture.cleanup();
  }
});

test("a missing Paseo home environment prevents resolution", async () => {
  const fixture = await createFixture();
  try {
    await withPluginEnvironment({ PASEO_HOME: undefined }, async () => {
      await assert.rejects(resolvePaseoHomeDirectory(), (error: unknown) =>
        assertRejection(error, [/PASEO_HOME/, /not set/i, /standard launcher/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an empty Paseo home environment prevents resolution", async () => {
  const fixture = await createFixture();
  try {
    await withPluginEnvironment({ PASEO_HOME: "" }, async () => {
      await assert.rejects(resolvePaseoHomeDirectory(), (error: unknown) =>
        assertRejection(error, [/PASEO_HOME/, /not set/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a relative Paseo home prevents resolution", async () => {
  const fixture = await createFixture();
  try {
    await withPluginEnvironment({ PASEO_HOME: join("relative", "paseo-home") }, async () => {
      await assert.rejects(resolvePaseoHomeDirectory(), (error: unknown) =>
        assertRejection(error, [
          /Paseo home directory/i,
          /not an absolute path/i,
          /relative paths/i,
        ]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a tilde Paseo home prevents resolution", async () => {
  const fixture = await createFixture();
  try {
    await withPluginEnvironment({ PASEO_HOME: join("~", "paseo-home") }, async () => {
      await assert.rejects(resolvePaseoHomeDirectory(), (error: unknown) =>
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
      await assert.rejects(resolvePaseoHomeDirectory(), (error: unknown) =>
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
      await assert.rejects(resolvePaseoHomeDirectory(), (error: unknown) =>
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
      await assert.rejects(resolvePaseoHomeDirectory(), (error: unknown) =>
        assertRejection(error, [/Paseo home directory/i, /cannot be resolved/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});
