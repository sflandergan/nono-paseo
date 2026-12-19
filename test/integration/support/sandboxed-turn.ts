import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { StartedTestContainer } from "testcontainers";
import { asRecord, readContainerFile } from "./commands.ts";
import type { Environment } from "./environment.ts";

export const TURN_TIMEOUT_MS = 180_000;

export interface ToolCallResult {
  readonly callId: string;
  readonly name: string;
  readonly command: string;
  /** The pinned timeline producer reports a shell command's status in `metadata.exit`. */
  readonly exitCode: number | null;
  readonly detailKeys: readonly string[];
  readonly metadataKeys: readonly string[];
  readonly output: string;
  readonly error: string | null;
}

export interface TurnToolNames {
  readonly requestCount: number;
  readonly toolNames: readonly string[];
}

/** A scripted turn's commands, keyed by a name that says what each command proves. */
export type ScriptedCommands<Name extends string> = Readonly<Record<Name, string>>;

/** The shell tool call of each named command in one scripted turn. */
export type ScriptedTurnCalls<Name extends string> = Readonly<Record<Name, ToolCallResult>>;

type TimelineEntry = Awaited<
  ReturnType<PaseoAgentHandle["timeline"]["refetch"]>
>["entries"][number];

/**
 * Runs one scripted turn and returns each named command's shell tool call.
 *
 * The plan travels only through the fixture model prompt; the model server replays each command,
 * in the insertion order of `commands`, as a `shell` tool call and ends with
 * `PROFILE_APPLICATION_DONE:<token>`. Names must not be integer-like, so insertion order holds.
 */
export async function runScriptedTurn<const Name extends string>(
  environment: Environment,
  agent: PaseoAgentHandle,
  token: string,
  commands: ScriptedCommands<Name>,
): Promise<ScriptedTurnCalls<Name>> {
  const names = Object.keys(commands) as Name[];
  const plan = JSON.stringify({ token, commands: names.map((name) => commands[name]) });
  const prompt = `PROFILE_APPLICATION_TURN:\nPROFILE_APPLICATION_PLAN_B64:${Buffer.from(plan).toString("base64url")}`;
  const result = await agent.run(prompt, { timeoutMs: TURN_TIMEOUT_MS });
  assert.equal(result.status, "idle", `turn failed: ${result.error ?? result.status}`);
  assert.equal(result.lastMessage, `PROFILE_APPLICATION_DONE:${token}`);
  const page = await agent.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
  const indexedCalls: [number, ToolCallResult][] = [];
  for (const call of toolCallsFrom(page.entries)) {
    const prefix = `call_${token}_`;
    if (!call.callId.startsWith(prefix)) continue;
    const index = Number(call.callId.slice(prefix.length));
    if (Number.isInteger(index)) indexedCalls.push([index, call]);
  }
  const byIndex = new Map(indexedCalls);
  assert.equal(
    byIndex.size,
    names.length,
    `expected ${names.length} tool calls, got ${byIndex.size}`,
  );
  for (let index = 0; index < names.length; index += 1) {
    assert.ok(byIndex.has(index), `missing tool call "${names[index]}": ${commands[names[index]]}`);
  }
  return Object.fromEntries(
    names.map((name, index) => [name, byIndex.get(index) as ToolCallResult]),
  ) as ScriptedTurnCalls<Name>;
}

function toolCallsFrom(entries: readonly TimelineEntry[]): ToolCallResult[] {
  const calls: ToolCallResult[] = [];
  for (const entry of entries) {
    const item = entry.item;
    if (!("type" in item) || item.type !== "tool_call") continue;
    const detail = asRecord(item.detail);
    const metadata = asRecord(item.metadata);
    // The timeline producer reports shell exit status as `metadata.exit`; the protocol's
    // optional `detail.exitCode` is absent, so assertions use this single field.
    const exitCode = typeof metadata["exit"] === "number" ? metadata["exit"] : null;
    calls.push({
      callId: typeof item.callId === "string" ? item.callId : "",
      name: typeof item.name === "string" ? item.name : "",
      command: typeof detail["command"] === "string" ? detail["command"] : "",
      output: typeof detail["output"] === "string" ? detail["output"] : "",
      exitCode,
      detailKeys: Object.keys(detail).sort(),
      metadataKeys: Object.keys(metadata).sort(),
      error: typeof item.error === "string" ? item.error : null,
    });
  }
  return calls;
}

export function assertSuccess(call: ToolCallResult | undefined): void {
  assert.ok(call, "missing tool call");
  assert.equal(call.name, "shell");
  assert.equal(call.exitCode, 0, `command failed: ${call.output}`);
  assert.equal(call.error, null);
}

export function assertDeniedRead(
  call: ToolCallResult | undefined,
  inputPath: string,
  outputPath: string,
): void {
  assert.ok(call, `missing denied read for ${inputPath}`);
  assert.equal(call.name, "shell");
  assert.equal(call.exitCode, 1, `expected a non-zero exit for ${inputPath}: ${call.output}`);
  assert.match(call.output, /Permission denied/);
  assert.ok(
    call.output.includes(inputPath),
    `error does not name the denied input ${inputPath}: ${call.output}`,
  );
  assert.equal(
    call.output.includes(outputPath),
    false,
    `redirection to ${outputPath} failed: ${call.output}`,
  );
}

export function assertDeniedWriteDenial(
  call: ToolCallResult | undefined,
  targetPath: string,
  operation: "creation" | "modification",
): void {
  assert.ok(call, `missing denied ${operation} for ${targetPath}`);
  assert.equal(call.name, "shell");
  assert.equal(
    call.exitCode,
    1,
    `expected a non-zero exit for ${operation} of ${targetPath}: ${call.output}`,
  );
  assert.match(call.output, /Permission denied/);
  assert.ok(
    call.output.includes(targetPath),
    `error does not name the denied ${operation} target ${targetPath}: ${call.output}`,
  );
}

/**
 * Reads the model tool names offered during one scripted turn.
 *
 * The fixture model server records the decoded turn token beside every request's tool list, so a
 * Paseo OpenCode plugin assertion is scoped to the current turn rather than any earlier request in
 * the log.
 */
export async function readTurnToolNames(
  container: StartedTestContainer,
  token: string,
): Promise<TurnToolNames> {
  const content = (await readContainerFile(container, "/work/model-logs/requests.jsonl")).toString(
    "utf8",
  );
  let requestCount = 0;
  const names: string[] = [];
  for (const line of content.split("\n")) {
    if (line.trim() === "") continue;
    const request = asRecord(JSON.parse(line));
    if (request["token"] !== token) continue;
    requestCount += 1;
    if (!Array.isArray(request["tools"])) continue;
    for (const tool of request["tools"]) {
      if (typeof tool === "string") names.push(tool);
    }
  }
  return { requestCount, toolNames: [...new Set(names)].sort() };
}
