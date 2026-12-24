import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { type FilePath, resolveFilePath } from "./file-path.ts";

/** Finds the nono executable that the Paseo daemon uses. */

const NONO_EXECUTABLE = "nono";

/** Searches the daemon `PATH` and returns the canonical path; rejects when nono is not on it. */
export async function findNonoExecutable(): Promise<FilePath> {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (directory === "") {
      continue;
    }
    const candidate = join(directory, NONO_EXECUTABLE);
    try {
      const entry = await stat(candidate);
      if (!entry.isFile()) {
        continue;
      }
      await access(candidate, constants.X_OK);
      return await resolveFilePath(candidate, "nono executable");
    } catch {
      // This PATH entry does not contain a usable nono executable.
    }
  }
  throw new Error(
    `nono was not found on the daemon PATH. Install nono and ensure "${NONO_EXECUTABLE}" is ` +
      "available to the Paseo daemon.",
  );
}
