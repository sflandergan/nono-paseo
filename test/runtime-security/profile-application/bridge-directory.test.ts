import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveOpenCodeBridgeDirectory } from "../../../src/runtime-security/profile-application/bridge-directory.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

interface BridgeFixture {
  readonly root: string;
  cleanup(): Promise<void>;
}

async function createFixture(): Promise<BridgeFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "bridge-directory-"));
  return {
    root,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function createBridgeLayout(home: string): Promise<string> {
  const bridge = join(home, "runtime", "opencode");
  await mkdir(bridge, { recursive: true });
  return bridge;
}

// These tests mutate the plugin process environment and must stay sequential. node:test runs
// top-level tests in a file sequentially by default; do not enable concurrency here.
async function withDaemonHome<T>(
  value: string | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = process.env.PASEO_HOME;
  setDaemonHome(value);
  try {
    return await operation();
  } finally {
    setDaemonHome(previous);
  }
}

function setDaemonHome(value: string | undefined): void {
  if (value === undefined) {
    delete process.env.PASEO_HOME;
  } else {
    process.env.PASEO_HOME = value;
  }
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

test("an absolute custom daemon home resolves its existing generated bridge directory", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "Paseo Home $draft; & cache");
    const bridge = await createBridgeLayout(home);

    const resolved = await withDaemonHome(home, resolveOpenCodeBridgeDirectory);

    assert.equal(resolved, join(await realpath(home), "runtime", "opencode"));
    assert.equal(resolved, await realpath(bridge));
  } finally {
    await fixture.cleanup();
  }
});

test("a symlinked daemon home resolves the bridge under the canonical home", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "real home");
    await createBridgeLayout(home);
    const homeLink = join(fixture.root, "daemon-home-link");
    await symlink(home, homeLink);

    const resolved = await withDaemonHome(homeLink, resolveOpenCodeBridgeDirectory);

    assert.equal(resolved, join(await realpath(home), "runtime", "opencode"));
  } finally {
    await fixture.cleanup();
  }
});

test("an existing generated parent without a v2 digest package is accepted", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "paseo-home");
    const bridge = await createBridgeLayout(home);
    await writeFile(join(bridge, `paseo-${"a".repeat(64)}.mjs`), "// v1 bridge artifact");

    const resolved = await withDaemonHome(home, resolveOpenCodeBridgeDirectory);

    assert.equal(resolved, join(await realpath(home), "runtime", "opencode"));
  } finally {
    await fixture.cleanup();
  }
});

test("a missing daemon home environment prevents bridge resolution", async () => {
  const fixture = await createFixture();
  try {
    await withDaemonHome(undefined, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/PASEO_HOME/, /not set/i, /standard launcher/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an empty daemon home environment prevents bridge resolution", async () => {
  const fixture = await createFixture();
  try {
    await withDaemonHome("", async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/PASEO_HOME/, /not set/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a relative daemon home prevents bridge resolution", async () => {
  const fixture = await createFixture();
  try {
    await withDaemonHome(join("relative", "paseo-home"), async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/daemon home/i, /not an absolute path/i, /relative paths/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a tilde daemon home prevents bridge resolution", async () => {
  const fixture = await createFixture();
  try {
    await withDaemonHome(join("~", "paseo-home"), async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/daemon home/i, /not an absolute path/i, /tilde/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a missing daemon home directory is rejected without creating it", async () => {
  const fixture = await createFixture();
  const home = join(fixture.root, "missing-home");
  try {
    await withDaemonHome(home, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/daemon home/i, /does not exist/i, /standard launcher/i]),
      );
    });
    await assertPathMissing(home);
  } finally {
    await fixture.cleanup();
  }
});

test("a file in place of the daemon home is rejected", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "paseo-home-file");
    await writeFile(home, "not a directory");

    await withDaemonHome(home, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/daemon home/i, /not a directory/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an unresolvable daemon home is rejected", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "daemon-home-loop");
    await symlink(home, home);

    await withDaemonHome(home, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/daemon home/i, /cannot be resolved/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a missing generated bridge directory is rejected without creating it", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "paseo-home");
    await mkdir(join(home, "runtime"), { recursive: true });
    const bridge = join(home, "runtime", "opencode");

    await withDaemonHome(home, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [
          /generated OpenCode bridge directory/i,
          /does not exist/i,
          /repair the generated runtime layout/i,
        ]),
      );
    });
    await assertPathMissing(bridge);
  } finally {
    await fixture.cleanup();
  }
});

test("a file in place of the generated bridge directory is rejected", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "paseo-home");
    await mkdir(join(home, "runtime"), { recursive: true });
    await writeFile(join(home, "runtime", "opencode"), "not a directory");

    await withDaemonHome(home, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/generated OpenCode bridge directory/i, /not a directory/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an unresolvable generated bridge directory is rejected", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "paseo-home");
    const bridge = join(home, "runtime", "opencode");
    await mkdir(join(home, "runtime"), { recursive: true });
    await symlink(bridge, bridge);

    await withDaemonHome(home, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [/generated OpenCode bridge directory/i, /cannot be resolved/i]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a redirected runtime parent is rejected", async () => {
  const fixture = await createFixture();
  try {
    const home = join(fixture.root, "paseo-home");
    const redirectedRuntime = join(fixture.root, "redirected-runtime");
    await mkdir(home, { recursive: true });
    await mkdir(join(redirectedRuntime, "opencode"), { recursive: true });
    await symlink(redirectedRuntime, join(home, "runtime"));

    await withDaemonHome(home, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [
          /generated OpenCode bridge directory/i,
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
    const home = join(fixture.root, "paseo-home");
    const redirectedBridge = join(fixture.root, "redirected-opencode");
    await mkdir(join(home, "runtime"), { recursive: true });
    await mkdir(redirectedBridge, { recursive: true });
    await symlink(redirectedBridge, join(home, "runtime", "opencode"));

    await withDaemonHome(home, async () => {
      await assert.rejects(resolveOpenCodeBridgeDirectory(), (error: unknown) =>
        assertRejection(error, [
          /generated OpenCode bridge directory/i,
          /resolves to/i,
          /remove the redirect/i,
        ]),
      );
    });
  } finally {
    await fixture.cleanup();
  }
});
