/**
 * Lists the generated OpenCode runtime directory beneath the Paseo home.
 *
 * Inputs: `process.argv[2]`, the Paseo home path; the program lists `<home>/runtime/opencode`.
 * Output: one JSON object on stdout with `directory`, `entries`, and `error`. Each entry has
 * `name`, `size`, `isFile`, and `files` (child names for a directory). A missing or unreadable
 * directory is reported in `error` instead of crashing, so the caller can fail with context.
 * Invocation: `node /fixtures/inspect-runtime-directory.mjs /home/paseo/.paseo`.
 */
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const directory = join(process.argv[2], "runtime", "opencode");
try {
  const entries = readdirSync(directory).map((name) => {
    const entry = statSync(join(directory, name));
    const files = entry.isDirectory() ? readdirSync(join(directory, name)) : [];
    return { name, size: entry.size, isFile: entry.isFile(), files };
  });
  process.stdout.write(JSON.stringify({ directory, entries, error: null }));
} catch (error) {
  process.stdout.write(JSON.stringify({ directory, entries: [], error: String(error) }));
}
