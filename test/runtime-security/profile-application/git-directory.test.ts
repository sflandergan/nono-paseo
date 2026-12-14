import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  type DirectoryPath,
  type DirectoryRole,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import { resolveGitReadDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

/**
 * A linked worktree layout under a fresh temp `root`: the workspace `scope`, its git
 * `directory` (`<commonDirectory>/worktrees/agent`), and the git `commonDirectory`
 * (`<root>/main/.git`, or `<scope>/shared` for the "inside scope" layout).
 */
interface GitFixture {
  readonly root: string;
  readonly scope: DirectoryPath;
  readonly directory: DirectoryPath;
  readonly commonDirectory: DirectoryPath;
  cleanup(): Promise<void>;
}

type Layout = "outside scope" | "inside scope";

async function createDirectory(path: string, role: DirectoryRole): Promise<DirectoryPath> {
  await mkdir(path, { recursive: true });
  return resolveDirectoryPath(path, role);
}

async function createRepository(path: string): Promise<DirectoryPath> {
  await mkdir(join(path, "objects"), { recursive: true });
  await mkdir(join(path, "refs"), { recursive: true });
  return resolveDirectoryPath(path, "git common directory");
}

/** Writes what git writes for a linked worktree: the `.git` pointer file, and `HEAD`, `gitdir`, `commondir` in the git directory. */
async function linkWorktree(scope: DirectoryPath, directory: DirectoryPath): Promise<void> {
  await writeFile(join(scope, ".git"), `gitdir: ${directory}\n`, "utf8");
  await writeFile(join(directory, "HEAD"), "ref: refs/heads/agent\n", "utf8");
  await writeFile(join(directory, "gitdir"), `${join(scope, ".git")}\n`, "utf8");
  await writeFile(join(directory, "commondir"), "../..\n", "utf8");
}

async function createLinkedWorktreeFixture(layout: Layout = "outside scope"): Promise<GitFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "git-directory-"));
  const scope = await createDirectory(join(root, "agent"), "workspace directory");
  const commonDirectory = await createRepository(
    layout === "inside scope" ? join(scope, "shared") : join(root, "main", ".git"),
  );
  const directory = await createDirectory(
    join(commonDirectory, "worktrees", "agent"),
    "git directory",
  );
  await linkWorktree(scope, directory);
  return {
    root,
    scope,
    directory,
    commonDirectory,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function withFixture(
  run: (fixture: GitFixture) => Promise<void>,
  layout?: Layout,
): Promise<void> {
  const fixture = await createLinkedWorktreeFixture(layout);
  try {
    await run(fixture);
  } finally {
    await fixture.cleanup();
  }
}

interface DiscoveryCase {
  readonly situation: string;
  readonly arrange: (fixture: GitFixture) => Promise<void>;
}

async function assertDiscovery(
  t: TestContext,
  cases: readonly DiscoveryCase[],
  expected: (fixture: GitFixture) => readonly DirectoryPath[],
): Promise<void> {
  for (const { situation, arrange } of cases) {
    await t.test(situation, () =>
      withFixture(async (fixture) => {
        await arrange(fixture);
        assert.deepEqual(await resolveGitReadDirectories(fixture.scope), expected(fixture));
      }),
    );
  }
}

const grantsBoth = (fixture: GitFixture): readonly DirectoryPath[] => [
  fixture.directory,
  fixture.commonDirectory,
];
const grantsNothing = (): readonly DirectoryPath[] => [];

test("a linked worktree is granted its git directories", async (t) => {
  await assertDiscovery(
    t,
    [
      { situation: "the pointer is absolute", arrange: async () => {} },
      {
        situation: "the pointer is relative",
        arrange: async (fixture) => {
          await writeFile(
            join(fixture.scope, ".git"),
            "gitdir: ../main/.git/worktrees/agent\n",
            "utf8",
          );
        },
      },
      {
        situation: "the pointer goes through a symbolic link to the repository",
        arrange: async (fixture) => {
          const alias = join(fixture.root, "main-alias");
          await symlink(join(fixture.root, "main"), alias);
          await writeFile(
            join(fixture.scope, ".git"),
            `gitdir: ${join(alias, ".git", "worktrees", "agent")}\n`,
            "utf8",
          );
        },
      },
      {
        situation: "the git directory's path back to the worktree is relative",
        arrange: async (fixture) => {
          await writeFile(join(fixture.directory, "gitdir"), "../../../../agent/.git\n", "utf8");
        },
      },
    ],
    grantsBoth,
  );
});

test("a git directory with shared objects is granted alone", async () => {
  await withFixture(async (fixture) => {
    await rm(join(fixture.directory, "commondir"));
    await mkdir(join(fixture.directory, "objects"), { recursive: true });
    await mkdir(join(fixture.directory, "refs"), { recursive: true });

    assert.deepEqual(await resolveGitReadDirectories(fixture.scope), [fixture.directory]);
  });
});

test("git directories inside the workspace are not granted", async () => {
  await withFixture(async (fixture) => {
    assert.deepEqual(await resolveGitReadDirectories(fixture.scope), []);
  }, "inside scope");
});

test("only the git common directory is granted when the git directory is inside the workspace", async () => {
  await withFixture(async (fixture) => {
    const worktreesFolder = await resolveDirectoryPath(
      join(fixture.commonDirectory, "worktrees"),
      "workspace directory",
    );
    await linkWorktree(worktreesFolder, fixture.directory);

    assert.deepEqual(await resolveGitReadDirectories(worktreesFolder), [fixture.commonDirectory]);
  });
});

test("a .git that is not a plain file grants nothing", async (t) => {
  await assertDiscovery(
    t,
    [
      {
        situation: "there is no .git",
        arrange: async (fixture) => {
          await rm(join(fixture.scope, ".git"));
        },
      },
      {
        situation: "it is a directory",
        arrange: async (fixture) => {
          await rm(join(fixture.scope, ".git"));
          await mkdir(join(fixture.scope, ".git"));
        },
      },
      {
        situation: "it is a symbolic link to another worktree's .git file",
        arrange: async (fixture) => {
          const otherScope = await createDirectory(
            join(fixture.root, "other"),
            "workspace directory",
          );
          const otherDirectory = await createDirectory(
            join(fixture.commonDirectory, "worktrees", "other"),
            "git directory",
          );
          await linkWorktree(otherScope, otherDirectory);
          await rm(join(fixture.scope, ".git"));
          await symlink(join(otherScope, ".git"), join(fixture.scope, ".git"));
        },
      },
      {
        situation: "it is a dangling symbolic link",
        arrange: async (fixture) => {
          await rm(join(fixture.scope, ".git"));
          await symlink(join(fixture.root, "missing-target"), join(fixture.scope, ".git"));
        },
      },
      {
        situation: "it is a fifo",
        arrange: async (fixture) => {
          await rm(join(fixture.scope, ".git"));
          execFileSync("mkfifo", [join(fixture.scope, ".git")]);
        },
      },
    ],
    grantsNothing,
  );
});

test("an unusable git pointer grants nothing", async (t) => {
  await assertDiscovery(
    t,
    [
      {
        situation: "the first line is not a gitdir pointer",
        arrange: async (fixture) => {
          await writeFile(join(fixture.scope, ".git"), "not a gitdir pointer\n", "utf8");
        },
      },
      {
        situation: "the pointer is empty",
        arrange: async (fixture) => {
          await writeFile(join(fixture.scope, ".git"), "gitdir:   \n", "utf8");
        },
      },
      {
        situation: "the pointer names a missing directory",
        arrange: async (fixture) => {
          await writeFile(
            join(fixture.scope, ".git"),
            `gitdir: ${join(fixture.root, "missing-gitdir")}\n`,
            "utf8",
          );
        },
      },
    ],
    grantsNothing,
  );
});

test("a git directory not pointing back to the workspace grants nothing", async (t) => {
  await assertDiscovery(
    t,
    [
      {
        situation: "the git directory has no back-pointer",
        arrange: async (fixture) => {
          await rm(join(fixture.directory, "gitdir"));
        },
      },
      {
        situation: "the back-pointer names a different workspace",
        arrange: async (fixture) => {
          const other = await createDirectory(join(fixture.root, "other"), "workspace directory");
          await writeFile(join(other, ".git"), "gitdir: elsewhere\n", "utf8");
          await writeFile(join(fixture.directory, "gitdir"), `${join(other, ".git")}\n`, "utf8");
        },
      },
    ],
    grantsNothing,
  );
});

test("a git directory lacking git's worktree structure grants nothing", async (t) => {
  await assertDiscovery(
    t,
    [
      {
        situation: "the git directory has no HEAD",
        arrange: async (fixture) => {
          await rm(join(fixture.directory, "HEAD"));
        },
      },
      {
        situation: "the git common directory has no objects",
        arrange: async (fixture) => {
          await rm(join(fixture.commonDirectory, "objects"), { recursive: true });
        },
      },
      {
        situation: "the git common directory has no refs",
        arrange: async (fixture) => {
          await rm(join(fixture.commonDirectory, "refs"), { recursive: true });
        },
      },
      {
        situation: "the git directory is not under the common directory's worktrees folder",
        arrange: async (fixture) => {
          const elsewhere = await createDirectory(
            join(fixture.commonDirectory, "elsewhere", "agent"),
            "git directory",
          );
          await linkWorktree(fixture.scope, elsewhere);
        },
      },
      {
        situation: "there is no commondir file and the git directory has no objects or refs",
        arrange: async (fixture) => {
          await rm(join(fixture.directory, "commondir"));
        },
      },
      {
        situation: "the commondir entry is a dangling symbolic link",
        arrange: async (fixture) => {
          await rm(join(fixture.directory, "commondir"));
          await symlink(join(fixture.root, "missing-target"), join(fixture.directory, "commondir"));
          await mkdir(join(fixture.directory, "objects"), { recursive: true });
          await mkdir(join(fixture.directory, "refs"), { recursive: true });
        },
      },
    ],
    grantsNothing,
  );
});
