import assert from "node:assert/strict";
import type { StartedTestContainer } from "testcontainers";
import { asRecord, execInContainer, waitFor } from "./commands.ts";

export const PROCESS_TIMEOUT_MS = 30_000;

export interface ParentProcess {
  readonly pid: number;
  readonly exe: string | null;
  readonly comm: string;
  readonly cmd: string;
}

export interface ServerProcess {
  readonly pid: number;
  readonly exe: string;
  readonly cmdline: readonly string[];
  readonly marker: string | null;
  readonly agentId: string | null;
  readonly opencodeConfig: string | null;
  readonly parents: readonly ParentProcess[];
  readonly hasNonoAncestor: boolean;
}

/**
 * Reads the OpenCode server processes and their ancestry from the disposable container.
 *
 * The fixture program reports raw parent records; nono ancestry is derived here so the
 * predicate lives in exactly one place.
 */
export async function inspectServers(container: StartedTestContainer): Promise<ServerProcess[]> {
  const result = await execInContainer(container, ["node", "/fixtures/inspect-servers.mjs"]);
  assert.equal(result.exitCode, 0, `process inspection failed: ${result.stderr}`);
  const parsed: unknown = JSON.parse(result.stdout);
  assert.ok(Array.isArray(parsed));
  return parsed.map(parseServerProcess);
}

function parseServerProcess(value: unknown): ServerProcess {
  const record = asRecord(value);
  assert.ok(typeof record["pid"] === "number");
  assert.ok(typeof record["exe"] === "string");
  assert.ok(Array.isArray(record["cmdline"]));
  assert.ok(Array.isArray(record["parents"]));
  const parents = (record["parents"] as unknown[]).map(parseParentProcess);
  return {
    pid: record["pid"] as number,
    exe: record["exe"] as string,
    cmdline: (record["cmdline"] as unknown[]).filter(
      (item): item is string => typeof item === "string",
    ),
    marker: typeof record["marker"] === "string" ? record["marker"] : null,
    agentId: typeof record["agentId"] === "string" ? record["agentId"] : null,
    opencodeConfig: typeof record["opencodeConfig"] === "string" ? record["opencodeConfig"] : null,
    parents,
    hasNonoAncestor: parents.some(isNonoParent),
  };
}

function parseParentProcess(value: unknown): ParentProcess {
  const entry = asRecord(value);
  return {
    pid: typeof entry["pid"] === "number" ? entry["pid"] : 0,
    exe: typeof entry["exe"] === "string" ? entry["exe"] : null,
    comm: typeof entry["comm"] === "string" ? entry["comm"] : "",
    cmd: typeof entry["cmd"] === "string" ? entry["cmd"] : "",
  };
}

function isNonoParent(parent: ParentProcess): boolean {
  return (
    parent.comm === "nono" ||
    (parent.exe !== null && parent.exe.endsWith("/nono")) ||
    /(^|\/)nono(?:\s|$)/.test(parent.cmd)
  );
}

export function findNonoParent(server: ServerProcess): ParentProcess | undefined {
  return server.parents.find(isNonoParent);
}

export async function findAgentServer(
  container: StartedTestContainer,
  marker: string,
  agentId: string,
): Promise<ServerProcess> {
  const servers = await inspectServers(container);
  const server = servers.find(
    (candidate) => candidate.marker === marker && candidate.agentId === agentId,
  );
  assert.ok(server, `no OpenCode server is associated with agent ${agentId}`);
  return server;
}

export async function waitForNoNonoServers(
  container: StartedTestContainer,
  label: string,
): Promise<void> {
  await waitFor(
    label,
    async () => (await inspectServers(container)).every((server) => !server.hasNonoAncestor),
    PROCESS_TIMEOUT_MS,
  );
}

export async function hasNonoProcess(container: StartedTestContainer): Promise<boolean> {
  const result = await execInContainer(container, ["ps", "-eo", "args"]);
  assert.equal(result.exitCode, 0, `process listing failed: ${result.stderr}`);
  return /\bnono run\b/.test(result.stdout);
}
