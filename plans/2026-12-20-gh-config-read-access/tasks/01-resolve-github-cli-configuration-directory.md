# Task 01 — Resolve the GitHub CLI configuration directory

**Objective:** Add a resolver that selects the host's GitHub CLI configuration directory from the
plugin's trusted environment, canonicalizes it, and returns `DirectoryPath | null`.

**Dependencies:** None. Tasks 02 and 03 depend on this task.

**Files:**

- Create: `src/runtime-security/profile-application/github-cli-configuration-directory.ts`
- Modify: `src/runtime-security/profile-application/directory-path.ts:22-29`
- Test: `test/runtime-security/profile-application/github-cli-configuration-directory.test.ts`

**Interfaces:**

- Consumes: `resolveDirectoryPath(directory: string, directoryRole: DirectoryRole): Promise<DirectoryPath>`
  and the `DirectoryPath` type from `src/runtime-security/profile-application/directory-path.ts`;
  `withPluginEnvironment(overrides, operation)` from
  `test/runtime-security/profile-application/plugin-environment.ts` (test helper; an
  `undefined` override deletes the variable).
- Produces: `resolveGitHubCliConfigurationDirectory(): Promise<DirectoryPath | null>` from the
  new module, and the new `DirectoryRole` member `"GitHub CLI configuration directory"`.
  Task 03 imports the function; Task 02's tests use the role string to build fixtures.

- [ ] **Step 1: Write the failing test**

Create `test/runtime-security/profile-application/github-cli-configuration-directory.test.ts`
with this exact content:

```ts
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveDirectoryPath } from "../../../src/runtime-security/profile-application/directory-path.ts";
import { resolveGitHubCliConfigurationDirectory } from "../../../src/runtime-security/profile-application/github-cli-configuration-directory.ts";
import { withPluginEnvironment } from "./plugin-environment.ts";

/** Resolves the host GitHub CLI configuration directory from the plugin's trusted environment. */

const fixtureParent = join(tmpdir(), "nono-paseo");

interface ResolutionFixture {
  readonly root: string;
  readonly ghConfigDirectory: string;
  readonly xdgConfigHome: string;
  readonly xdgGhDirectory: string;
  readonly home: string;
  readonly homeGhDirectory: string;
  cleanup(): Promise<void>;
}

async function createFixture(): Promise<ResolutionFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "github-cli-"));
  const ghConfigDirectory = join(root, "gh-config");
  const xdgConfigHome = join(root, "xdg");
  const xdgGhDirectory = join(xdgConfigHome, "gh");
  const home = join(root, "home");
  const homeGhDirectory = join(home, ".config", "gh");
  await mkdir(ghConfigDirectory, { recursive: true });
  await mkdir(xdgGhDirectory, { recursive: true });
  await mkdir(homeGhDirectory, { recursive: true });
  return {
    root,
    ghConfigDirectory,
    xdgConfigHome,
    xdgGhDirectory,
    home,
    homeGhDirectory,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

function environment(
  fixture: ResolutionFixture,
  overrides: Readonly<Record<string, string | undefined>> = {},
): Readonly<Record<string, string | undefined>> {
  return {
    GH_CONFIG_DIR: fixture.ghConfigDirectory,
    XDG_CONFIG_HOME: fixture.xdgConfigHome,
    HOME: fixture.home,
    ...overrides,
  };
}

async function resolveWith(
  fixture: ResolutionFixture,
  overrides: Readonly<Record<string, string | undefined>> = {},
): Promise<string | null> {
  return withPluginEnvironment(environment(fixture, overrides), () =>
    resolveGitHubCliConfigurationDirectory(),
  );
}

test("the directory named by GH_CONFIG_DIR is the GitHub CLI configuration directory", async () => {
  const fixture = await createFixture();
  try {
    assert.equal(
      await resolveWith(fixture),
      await resolveDirectoryPath(fixture.ghConfigDirectory, "GitHub CLI configuration directory"),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("the gh directory under XDG_CONFIG_HOME is the GitHub CLI configuration directory when GH_CONFIG_DIR gives no directory", async (t) => {
  const cases = [
    ["GH_CONFIG_DIR is unset", undefined],
    ["GH_CONFIG_DIR is empty", ""],
  ] as const;
  for (const [situation, ghConfigDir] of cases) {
    await t.test(situation, async () => {
      const fixture = await createFixture();
      try {
        assert.equal(
          await resolveWith(fixture, { GH_CONFIG_DIR: ghConfigDir }),
          await resolveDirectoryPath(
            fixture.xdgGhDirectory,
            "GitHub CLI configuration directory",
          ),
        );
      } finally {
        await fixture.cleanup();
      }
    });
  }
});

test("the .config/gh directory under the home directory is the GitHub CLI configuration directory when GH_CONFIG_DIR and XDG_CONFIG_HOME give no directory", async (t) => {
  const cases = [
    ["GH_CONFIG_DIR and XDG_CONFIG_HOME are unset", { GH_CONFIG_DIR: undefined, XDG_CONFIG_HOME: undefined }],
    ["GH_CONFIG_DIR and XDG_CONFIG_HOME are empty", { GH_CONFIG_DIR: "", XDG_CONFIG_HOME: "" }],
  ] as const;
  for (const [situation, overrides] of cases) {
    await t.test(situation, async () => {
      const fixture = await createFixture();
      try {
        assert.equal(
          await resolveWith(fixture, overrides),
          await resolveDirectoryPath(
            fixture.homeGhDirectory,
            "GitHub CLI configuration directory",
          ),
        );
      } finally {
        await fixture.cleanup();
      }
    });
  }
});

test("a relative candidate yields no GitHub CLI configuration directory", async (t) => {
  const cases = [
    [
      "GH_CONFIG_DIR is relative while the other directories exist",
      { GH_CONFIG_DIR: "relative/gh" },
    ],
    [
      "XDG_CONFIG_HOME is relative while the home directory exists",
      { GH_CONFIG_DIR: undefined, XDG_CONFIG_HOME: "relative/xdg" },
    ],
    [
      "the home directory is relative",
      { GH_CONFIG_DIR: undefined, XDG_CONFIG_HOME: undefined, HOME: "relative/home" },
    ],
  ] as const;
  for (const [situation, overrides] of cases) {
    await t.test(situation, async () => {
      const fixture = await createFixture();
      try {
        assert.equal(await resolveWith(fixture, overrides), null);
      } finally {
        await fixture.cleanup();
      }
    });
  }
});

test("a missing candidate yields no GitHub CLI configuration directory", async (t) => {
  await t.test("GH_CONFIG_DIR names a missing directory while the other directories exist", async () => {
    const fixture = await createFixture();
    try {
      assert.equal(
        await resolveWith(fixture, { GH_CONFIG_DIR: join(fixture.root, "missing-gh") }),
        null,
      );
    } finally {
      await fixture.cleanup();
    }
  });
  await t.test("the home fallback directory is missing", async () => {
    const fixture = await createFixture();
    try {
      await rm(fixture.homeGhDirectory, { recursive: true });
      assert.equal(
        await resolveWith(fixture, { GH_CONFIG_DIR: undefined, XDG_CONFIG_HOME: undefined }),
        null,
      );
    } finally {
      await fixture.cleanup();
    }
  });
});

test("a regular file named by GH_CONFIG_DIR yields no GitHub CLI configuration directory", async () => {
  const fixture = await createFixture();
  try {
    const file = join(fixture.root, "gh-config-file");
    await writeFile(file, "not a directory\n", "utf8");

    assert.equal(await resolveWith(fixture, { GH_CONFIG_DIR: file }), null);
  } finally {
    await fixture.cleanup();
  }
});

test("a symlinked GitHub CLI configuration directory resolves to its target directory", async () => {
  const fixture = await createFixture();
  try {
    const target = join(fixture.root, "real-gh");
    const link = join(fixture.root, "gh-link");
    await mkdir(target, { recursive: true });
    await symlink(target, link);

    assert.equal(
      await resolveWith(fixture, { GH_CONFIG_DIR: link }),
      await resolveDirectoryPath(target, "GitHub CLI configuration directory"),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a daemon environment with no GH_CONFIG_DIR, no XDG_CONFIG_HOME, and no usable HOME yields no GitHub CLI configuration directory", async (t) => {
  // A daemon started without a home directory (for example under `env -i`) is rare, but the
  // resolver must return null for it instead of failing the opening.
  const cases = [
    ["HOME is unset", { HOME: undefined }],
    ["HOME is empty", { HOME: "" }],
  ] as const;
  for (const [situation, home] of cases) {
    await t.test(situation, async () => {
      const fixture = await createFixture();
      try {
        assert.equal(
          await resolveWith(fixture, {
            GH_CONFIG_DIR: undefined,
            XDG_CONFIG_HOME: undefined,
            ...home,
          }),
          null,
        );
      } finally {
        await fixture.cleanup();
      }
    });
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/runtime-security/profile-application/github-cli-configuration-directory.test.ts`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for
`src/runtime-security/profile-application/github-cli-configuration-directory.ts`.

- [ ] **Step 3: Write minimal implementation**

First add the directory role in `src/runtime-security/profile-application/directory-path.ts`.
Replace:

```ts
export type DirectoryRole =
  | "agent working directory"
  | "workspace directory"
  | "Paseo home directory"
  | "OpenCode runtime directory"
  | "buildx directory"
  | "git directory"
  | "git common directory";
```

with:

```ts
export type DirectoryRole =
  | "agent working directory"
  | "workspace directory"
  | "Paseo home directory"
  | "OpenCode runtime directory"
  | "buildx directory"
  | "git directory"
  | "git common directory"
  | "GitHub CLI configuration directory";
```

Then create `src/runtime-security/profile-application/github-cli-configuration-directory.ts`
with this exact content:

```ts
import { join } from "node:path";
import { type DirectoryPath, resolveDirectoryPath } from "./directory-path.ts";

/**
 * Resolves the host's GitHub CLI configuration directory from the plugin's trusted environment.
 */

/**
 * Resolves the GitHub CLI configuration directory, or `null` when none is usable.
 *
 * The directory is selected exactly as `gh` selects it, from this process's environment only:
 * `GH_CONFIG_DIR` when nonempty, then `$XDG_CONFIG_HOME/gh` when `XDG_CONFIG_HOME` is nonempty,
 * then `$HOME/.config/gh`. Only unset or empty values fall through to the next step: a relative,
 * missing, or non-directory selected candidate yields `null` rather than a lower-priority
 * directory. The selected candidate is canonicalized, so a symlinked directory resolves to its
 * real target. Any lookup failure yields `null`: no grant follows from it and the opening is
 * never refused. No file inside the directory is read.
 */
export async function resolveGitHubCliConfigurationDirectory(): Promise<DirectoryPath | null> {
  const candidate = gitHubCliConfigurationDirectoryCandidate();
  if (candidate === null) {
    return null;
  }
  try {
    return await resolveDirectoryPath(candidate, "GitHub CLI configuration directory");
  } catch {
    return null;
  }
}

function gitHubCliConfigurationDirectoryCandidate(): string | null {
  const ghConfigDir = process.env["GH_CONFIG_DIR"];
  if (ghConfigDir !== undefined && ghConfigDir !== "") {
    return ghConfigDir;
  }
  const xdgConfigHome = process.env["XDG_CONFIG_HOME"];
  if (xdgConfigHome !== undefined && xdgConfigHome !== "") {
    return join(xdgConfigHome, "gh");
  }
  const home = process.env["HOME"];
  if (home !== undefined && home !== "") {
    return join(home, ".config", "gh");
  }
  return null;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm run format`
Expected: reformats the touched TypeScript files if needed; no other output.

Run: `node --test test/runtime-security/profile-application/github-cli-configuration-directory.test.ts`
Expected: PASS (all tests and subtests).

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/profile-application/github-cli-configuration-directory.ts src/runtime-security/profile-application/directory-path.ts test/runtime-security/profile-application/github-cli-configuration-directory.test.ts
git commit -m "Resolve the host GitHub CLI configuration directory (#32)"
```
