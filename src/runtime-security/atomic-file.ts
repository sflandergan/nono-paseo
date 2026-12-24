import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AbsolutePath } from "./absolute-path.ts";

/** Replaces a private file as a whole, through a temporary file in the same directory. */

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

/**
 * Creates missing parent directories mode 0700 and the file mode 0600. Readers and concurrent
 * writers never see a partial file, and a failed write removes its temporary file.
 */
export async function writeFileAtomically(path: AbsolutePath, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: DIRECTORY_MODE });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { encoding: "utf8", mode: FILE_MODE, flag: "wx" });
    await rename(temporaryPath, path);
  } catch (error) {
    // The write error explains the failure; a clean-up error must not replace it.
    await rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}
