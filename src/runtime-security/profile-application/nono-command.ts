import { execFile } from "node:child_process";
import { HOST_COMMAND_OUTPUT_LIMIT_BYTES } from "../host-command-limits.ts";
import type { DirectoryPath } from "./directory-path.ts";
import type { FilePath } from "./file-path.ts";

/** Runs one nono command on the host and captures its output. */

export interface NonoOutput {
  readonly stdout: string;
  readonly stderr: string;
}

export interface NonoCommandOptions {
  readonly signal?: AbortSignal;
  readonly timeout: number;
  /** nono's working directory, which it expands `$WORKDIR` from; the plugin's own by default. */
  readonly cwd?: DirectoryPath;
}

/** Rejects when the command fails; the error carries the command's `stderr`. */
export function runNono(
  executable: FilePath,
  args: readonly string[],
  options: NonoCommandOptions,
): Promise<NonoOutput> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      [...args],
      {
        encoding: "utf8",
        timeout: options.timeout,
        maxBuffer: HOST_COMMAND_OUTPUT_LIMIT_BYTES,
        signal: options.signal,
        cwd: options.cwd,
      },
      (error, stdout, stderr) => {
        if (error) {
          if (typeof (error as Error & { stderr?: unknown }).stderr !== "string") {
            (error as Error & { stderr?: string }).stderr = stderr;
          }
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}
