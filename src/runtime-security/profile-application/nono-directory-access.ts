import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { hostCommandTimeoutMs } from "../host-command-limits.ts";
import { isJsonObject } from "../json-object.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { resolveFilePath } from "./file-path.ts";
import { runNono } from "./nono-command.ts";

/** Asks nono what a sandboxed agent may do in a directory and which paths its profile denies. */

/** The access nono reports, in its own spelling; `none` when no grant covers the directory. */
export type NonoAccessLevel = "none" | "read" | "write" | "read+write";

export interface NonoDirectoryAccess {
  readonly access: NonoAccessLevel;
  /** The resolved profile's denied paths as nono writes them, patterns included. */
  readonly deniedPaths: readonly string[];
}

export interface NonoQueryOptions {
  readonly signal?: AbortSignal;
  /** The time by which the agent must be ready to start, in epoch milliseconds. */
  readonly deadline: number;
}

const NONO_QUERY_TIMEOUT_MS = 10_000;

/** Rejects when either answer cannot be obtained or understood. */
export async function readNonoDirectoryAccess(
  launchWrap: PluginLaunchWrap,
  directory: DirectoryPath,
  options: NonoQueryOptions,
): Promise<NonoDirectoryAccess> {
  const sandboxArguments = sandboxArgumentsOf(launchWrap);
  const profile = profileArgument(sandboxArguments);
  const executable = await resolveFilePath(launchWrap[0], "nono executable");
  const run = (args: readonly string[]) =>
    runNono(executable, args, {
      signal: options.signal,
      cwd: directory,
      timeout: hostCommandTimeoutMs(NONO_QUERY_TIMEOUT_MS, options.deadline),
    });
  const [why, manifest] = await Promise.all([
    run(["why", "--json", ...sandboxArguments, "--path", directory, "--op", "readwrite"]),
    run(["profile", "show", profile, "--format", "manifest"]),
  ]);
  return {
    access: parseAccessLevel(why.stdout),
    deniedPaths: parseDeniedPaths(manifest.stdout),
  };
}

/** The arguments of a `nono run --silent ... --` command that define its sandbox. */
function sandboxArgumentsOf(launchWrap: PluginLaunchWrap): readonly string[] {
  if (launchWrap[1] !== "run" || launchWrap[2] !== "--silent" || launchWrap.at(-1) !== "--") {
    throw new Error("the agent is not started through nono run");
  }
  return launchWrap.slice(3, -1);
}

/** The profile the agent runs with; both nono queries must use it. */
function profileArgument(sandboxArguments: readonly string[]): string {
  const index = sandboxArguments.indexOf("--profile");
  const profile = index === -1 ? undefined : sandboxArguments[index + 1];
  if (profile === undefined) throw new Error("the agent launch has no nono profile");
  return profile;
}

/** An answer that names no known level is not understood, so it cannot pass as granted. */
function parseAccessLevel(stdout: string): NonoAccessLevel {
  const answer: unknown = JSON.parse(stdout);
  if (!isJsonObject(answer)) throw new Error("nono why did not answer with an object");
  if (answer["status"] === "allowed") return knownAccessLevel(answer["access"]);
  if (answer["status"] !== "denied") {
    throw new Error("nono why reported no allowed or denied status");
  }
  const capability = answer["matching_capability"];
  if (!isJsonObject(capability)) return "none";
  const access = knownAccessLevel(capability["access"]);
  if (access === "read+write") throw new Error("nono why denied access it reports as granted");
  return access;
}

function knownAccessLevel(access: unknown): NonoAccessLevel {
  if (access === "read" || access === "write" || access === "read+write") return access;
  throw new Error(`nono why reported an unknown access level "${String(access)}"`);
}

/** A manifest without a `deny` list is not understood, so a renamed field cannot pass as empty. */
function parseDeniedPaths(stdout: string): readonly string[] {
  const manifest: unknown = JSON.parse(stdout);
  const filesystem = isJsonObject(manifest) ? manifest["filesystem"] : undefined;
  const deny = isJsonObject(filesystem) ? filesystem["deny"] : undefined;
  if (!Array.isArray(deny)) throw new Error("the nono manifest has no filesystem.deny list");
  return deny.map((entry) => {
    const path = isJsonObject(entry) ? entry["path"] : undefined;
    if (typeof path !== "string" || path === "") {
      throw new Error("a denied path in the nono manifest has no path");
    }
    return path;
  });
}
