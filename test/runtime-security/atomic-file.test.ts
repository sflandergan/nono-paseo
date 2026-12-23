import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { joinAbsolutePath } from "../../src/runtime-security/absolute-path.ts";
import { writeFileAtomically } from "../../src/runtime-security/atomic-file.ts";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../src/runtime-security/profile-application/directory-path.ts";

/** Private files that are replaced as a whole or not at all. */

async function createHome(t: TestContext): Promise<DirectoryPath> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "atomic-file-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return resolveDirectoryPath(root, "Paseo home directory");
}

test("a new file and the directory created for it are accessible only to their owner", async (t) => {
  const directory = joinAbsolutePath(await createHome(t), "private");
  const file = joinAbsolutePath(directory, "file.json");

  await writeFileAtomically(file, "contents");

  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
});

test("writing to an existing file replaces its contents", async (t) => {
  const file = joinAbsolutePath(await createHome(t), "file.json");
  await writeFileAtomically(file, "a longer first version");

  await writeFileAtomically(file, "second");

  assert.equal(await readFile(file, "utf8"), "second");
});

test("a write that cannot replace its destination fails and leaves no temporary file", async (t) => {
  const home = await createHome(t);
  const occupiedByDirectory = joinAbsolutePath(home, "file.json");
  await mkdir(occupiedByDirectory);

  await assert.rejects(writeFileAtomically(occupiedByDirectory, "contents"));

  assert.deepEqual(await readdir(home), ["file.json"]);
});

test("concurrent writes to one file leave one complete version and no temporary files", async (t) => {
  const home = await createHome(t);
  const file = joinAbsolutePath(home, "file.json");
  const versions = ["a", "b", "c"].map((letter) => letter.repeat(100_000));

  await Promise.all(versions.map((version) => writeFileAtomically(file, version)));

  assert.ok(versions.includes(await readFile(file, "utf8")));
  assert.deepEqual(await readdir(home), ["file.json"]);
});
