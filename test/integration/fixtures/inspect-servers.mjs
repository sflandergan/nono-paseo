/**
 * Reports OpenCode server processes and their ancestry inside the disposable container.
 *
 * Inputs: none; reads `/proc` for every `opencode serve` process.
 * Output: one JSON array on stdout. Each entry has `pid`, `exe`, `cmdline`, `marker`
 * (`PASEO_NONO_TEST_MARKER`), `agentId` (`PASEO_AGENT_ID`), `opencodeConfig`
 * (`OPENCODE_CONFIG_CONTENT`), and `parents` (up to 16 ancestors with `pid`, `exe`, `comm`,
 * `cmd`). The TypeScript caller derives nono ancestry from `parents` so that predicate lives in
 * one place.
 * Invocation: `node /fixtures/inspect-servers.mjs`.
 */
import { readFileSync, readdirSync, readlinkSync } from "node:fs";

const processes = [];
for (const name of readdirSync("/proc")) {
  if (!/^[0-9]+$/.test(name)) continue;
  const pid = Number(name);
  let exe;
  try {
    exe = readlinkSync("/proc/" + pid + "/exe");
  } catch {
    continue;
  }
  if (!exe.endsWith("/opencode")) continue;
  let cmdline;
  try {
    cmdline = readFileSync("/proc/" + pid + "/cmdline", "utf8").split("\0").filter(Boolean);
  } catch {
    continue;
  }
  if (!cmdline.includes("serve")) continue;
  const env = {};
  try {
    for (const pair of readFileSync("/proc/" + pid + "/environ", "utf8").split("\0")) {
      const separator = pair.indexOf("=");
      if (separator > 0) env[pair.slice(0, separator)] = pair.slice(separator + 1);
    }
  } catch {}
  const parents = [];
  let current = pid;
  for (let depth = 0; depth < 16; depth += 1) {
    let status;
    try {
      status = readFileSync("/proc/" + current + "/status", "utf8");
    } catch {
      break;
    }
    const match = /^PPid:\s+([0-9]+)$/m.exec(status);
    if (!match) break;
    const parent = Number(match[1]);
    if (!Number.isInteger(parent) || parent <= 1) break;
    let parentExe = null;
    try {
      parentExe = readlinkSync("/proc/" + parent + "/exe");
    } catch {}
    let parentComm = "";
    try {
      parentComm = readFileSync("/proc/" + parent + "/comm", "utf8").trim();
    } catch {}
    let parentCmd = "";
    try {
      parentCmd = readFileSync("/proc/" + parent + "/cmdline", "utf8").split("\0").filter(Boolean).join(" ");
    } catch {}
    parents.push({ pid: parent, exe: parentExe, comm: parentComm, cmd: parentCmd });
    current = parent;
  }
  processes.push({
    pid,
    exe,
    cmdline,
    marker: env.PASEO_NONO_TEST_MARKER ?? null,
    agentId: env.PASEO_AGENT_ID ?? null,
    opencodeConfig: env.OPENCODE_CONFIG_CONTENT ?? null,
    parents,
  });
}
process.stdout.write(JSON.stringify(processes));
