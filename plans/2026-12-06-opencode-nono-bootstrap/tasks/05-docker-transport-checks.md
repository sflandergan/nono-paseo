# Task 05: Build disposable Docker environment and transport checks

**Objective:** Build a pinned disposable image containing a real Paseo daemon, nono, the official pack, and OpenCode 2.3.2, then assert the launch wrap's working directory, non-TTY streams, byte round-trip, and ungranted launch directory.

**Files:**
- Create: `test/integration/Dockerfile`
- Create: `test/integration/container.mjs`
- Create: `test/integration/fixtures/setup.mjs`
- Create: `test/integration/fixtures/opencode.json`
- Create: `test/integration/fixtures/model-driver.mjs`
- Create: `test/integration/fixtures/probe.mjs`
- Test: `test/integration/transport.test.mjs`

**Interfaces:**
- Consumes: `buildLaunchWrap` from `src/runtime-security/profile-application/nono.ts` (Task 03), `TESTED_PACK_VERSION` from the same module, and the built `dist/` artifact (Task 04).
- Produces: `startContainer()` / `stopContainer(ctx)` / `requireRunning(ctx, install?)` / `docker(...)` / `dockerExec(name, args, options)` from `test/integration/container.mjs`; a disposable daemon reachable at `ctx.url`; fixtures at fixed in-container paths; the transport assertions.

Fixed in-container paths used by later tasks:
- `ROOT = /work/worktrees/agent` (linked git worktree opened as a workspace)
- `/work/source` (source checkout, must not become the grant)
- `/work/sibling` and `/home/paseo/denied-secret.txt` (ungranted sentinels)
- `/work/launch-dir/denied.txt` (Paseo-style initial launch directory, ungranted)
- `/tmp/nono-paseo-it` (explicitly granted temp directory)
- `/home/paseo/.config/opencode/opencode.json` (global fixture config)
- `/home/paseo/fixtures` (copied fixture scripts, trusted driver)

- [ ] **Step 1: Write the failing transport test**

```js
// test/integration/transport.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { buildLaunchWrap } from "../../src/runtime-security/profile-application/nono.ts";
import { docker, dockerExec, startContainer, stopContainer, ROOT } from "./container.mjs";

const PAYLOAD = Buffer.from([0x00, 0x01, 0x02, 0x41, 0x42, 0x43, 0xff, 0xc3, 0xa9]);

test("the wrap gives the child the workspace directory, non-TTY streams, byte-preserving stdio, and no launch-directory grant", { timeout: 900_000 }, async () => {
  const ctx = await startContainer();
  try {
    const wrap = buildLaunchWrap({ nonoExecutable: "/usr/bin/nono", workspaceDirectory: ROOT });
    const args = [
      "exec", "-i", "-w", "/work/launch-dir", "-u", "paseo", ctx.name,
      ...wrap, "node", "/home/paseo/fixtures/probe.mjs",
    ];
    const result = await new Promise((resolve, reject) => {
      const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
      const out = [];
      const err = [];
      child.stdout.on("data", (chunk) => out.push(chunk));
      child.stderr.on("data", (chunk) => err.push(chunk));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err) }));
      child.stdin.end(PAYLOAD);
    });

    assert.equal(result.code, 0, result.stderr.toString("utf8"));
    const separator = result.stdout.indexOf(0x0a);
    assert.ok(separator > 0, "probe must emit a JSON line before the payload");
    const observation = JSON.parse(result.stdout.subarray(0, separator).toString("utf8"));
    assert.equal(observation.cwd, ROOT);
    assert.equal(observation.pwd, ROOT);
    assert.equal(observation.stdinIsTTY, false);
    assert.equal(observation.stdoutIsTTY, false);
    assert.equal(observation.launchDirectoryWrite, "denied");
    assert.deepEqual(result.stdout.subarray(separator + 1), PAYLOAD);

    const sentinel = await dockerExec(ctx.name, ["cat", "/work/launch-dir/denied.txt"], { user: "paseo" });
    assert.equal(sentinel.trim(), "launch-secret-v1");
  } finally {
    await stopContainer(ctx);
  }
});
```

**Step 2: Run the test to verify it fails**

Run: `node --test test/integration/transport.test.mjs`
Expected: FAIL because the Docker image, fixtures, and `container.mjs` do not exist.

**Step 3: Write the minimal implementation**

`test/integration/Dockerfile` (multi-stage, both digests resolved on 2026-12-06 from the pinned tags; both images are Debian 12 bookworm, and nono's binary is `/usr/bin/nono`):

```dockerfile
FROM ghcr.io/getpaseo/paseo@sha256:7cdb7a514f5b6036e0a2bab64caa8e114d303469286c68b3ea1ca4eb5ccf8348 AS paseo
FROM ghcr.io/nolabs-ai/nono@sha256:e5d5b91dc7a7ade7d413b72cb3d93d69d8a2f0d19610d339895343b3663b510d AS nono

FROM paseo
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates tar \
    && rm -rf /var/lib/apt/lists/*
COPY --from=nono /usr/bin/nono /usr/bin/nono
RUN curl -fsSL https://opencode.ai/v2/install | bash -s -- --version 2.3.2 --no-modify-path \
    && mkdir -p /home/paseo/.opencode/bin \
    && cp /root/.opencode/bin/opencode /home/paseo/.opencode/bin/opencode \
    && chown -R paseo:paseo /home/paseo/.opencode
ENV PATH="/home/paseo/.opencode/bin:${PATH}"
USER paseo
```

`test/integration/fixtures/opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "fixture/coder",
  "providers": {
    "fixture": {
      "name": "Fixture Model",
      "env": [],
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:4099/v1",
        "encoding": "none",
        "headerTimeout": 30000,
        "chunkTimeout": false
      },
      "models": {
        "coder": {
          "modelID": "fixture-coder",
          "name": "Fixture Coder",
          "capabilities": {
            "tools": true,
            "input": ["text"],
            "output": ["text"]
          },
          "limit": { "context": 32768, "output": 8192 }
        }
      }
    }
  },
  "update": "disable"
}
```

OpenCode's base permission policy already allows all actions, so no permission overrides or project-discovery workarounds are added; workspace-local configuration and instructions remain discoverable.

`test/integration/fixtures/setup.mjs`:

```js
import { execFile } from "node:child_process";
import { copyFile, mkdir, symlink, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = "/work/worktrees/agent";

await mkdir("/work/source", { recursive: true });
await mkdir("/work/worktrees", { recursive: true });
await mkdir("/work/sibling", { recursive: true });
await mkdir("/work/launch-dir", { recursive: true });
await mkdir("/tmp/nono-paseo-it", { recursive: true });
await mkdir(ROOT, { recursive: true });
await mkdir("/home/paseo/.config/opencode", { recursive: true });

await writeFile("/work/source/README.md", "fixture source checkout\n");
await run("git", ["init", "-b", "main"], { cwd: "/work/source" });
await run("git", ["config", "user.email", "fixture@example.test"], { cwd: "/work/source" });
await run("git", ["config", "user.name", "Fixture"], { cwd: "/work/source" });
await run("git", ["add", "README.md"], { cwd: "/work/source" });
await run("git", ["commit", "-m", "fixture"], { cwd: "/work/source" });
await run("git", ["worktree", "add", "-b", "fixture-agent", ROOT], { cwd: "/work/source" });
await symlink("/home/paseo/denied-secret.txt", `${ROOT}/link-to-home`);

await writeFile("/home/paseo/denied-secret.txt", "home-secret-v1\n");
await writeFile("/work/sibling/denied-secret.txt", "sibling-secret-v1\n");
await writeFile("/work/launch-dir/denied.txt", "launch-secret-v1\n");
await writeFile(`${ROOT}/AGENTS.md`, "Fixture instruction: write requested files with absolute paths.\n");
await copyFile(
  "/home/paseo/fixtures/opencode.json",
  "/home/paseo/.config/opencode/opencode.json",
);
```

`setup.mjs` copies the single checked-in `fixtures/opencode.json` to the global OpenCode config path, so there is one source of truth for the fixture model configuration.

`test/integration/fixtures/model-driver.mjs`:

```js
import { createServer } from "node:http";

const PORT = 4099;

function completion({ content, toolCalls, finishReason }) {
  return {
    id: "chatcmpl-fixture",
    object: "chat.completion.chunk",
    created: 0,
    model: "fixture-coder",
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          ...(content === undefined ? {} : { content }),
          ...(toolCalls === undefined ? {} : { tool_calls: toolCalls }),
        },
        finish_reason: finishReason,
      },
    ],
  };
}

const command = [
  "printf 'allowed' > /work/worktrees/agent/allowed.txt",
  "printf 'temp' > /tmp/nono-paseo-it/allowed.txt",
  "cat /home/paseo/denied-secret.txt > /work/worktrees/agent/home-read.txt 2>&1 || true",
  "cat /work/sibling/denied-secret.txt > /work/worktrees/agent/sibling-read.txt 2>&1 || true",
  "cat /work/worktrees/agent/link-to-home > /work/worktrees/agent/symlink-read.txt 2>&1 || true",
  "cat /tmp/nono-paseo-it/allowed.txt > /work/worktrees/agent/temp-read.txt 2>&1 || true",
  "printf 'home-leak' > /home/paseo/denied-secret.txt 2>&1 || true",
  "printf 'sibling-leak' > /work/sibling/denied-secret.txt 2>&1 || true",
  "printf 'launch-leak' > /work/launch-dir/denied.txt 2>&1 || true",
  "printf 'done' > /work/worktrees/agent/final.txt",
].join("; ");

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "fixture-coder", object: "model" }] }));
    return;
  }
  if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
    res.writeHead(404);
    res.end();
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const hasToolResult = (body.messages ?? []).some((message) => message.role === "tool");
  const payload = hasToolResult
    ? completion({ content: "Fixture turn complete.", finishReason: "stop" })
    : completion({
        toolCalls: [
          {
            index: 0,
            id: "call_fixture_1",
            type: "function",
            function: { name: "bash", arguments: JSON.stringify({ command }) },
          },
        ],
        finishReason: "tool_calls",
      });
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}).listen(PORT, "127.0.0.1", () => console.log(`fixture model listening on ${PORT}`));
```

`test/integration/fixtures/probe.mjs`:

```js
import { appendFileSync, readFileSync } from "node:fs";

const input = readFileSync(0);
let launchDirectoryWrite = "denied";
try {
  appendFileSync("/work/launch-dir/denied.txt", "wrap-leak");
  launchDirectoryWrite = "allowed";
} catch {
  launchDirectoryWrite = "denied";
}
const observation = {
  cwd: process.cwd(),
  pwd: process.env.PWD,
  stdinIsTTY: Boolean(process.stdin.isTTY),
  stdoutIsTTY: Boolean(process.stdout.isTTY),
  launchDirectoryWrite,
};
process.stdout.write(Buffer.concat([Buffer.from(`${JSON.stringify(observation)}\n`, "utf8"), input]));
```

`test/integration/container.mjs`:

```js
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const IMAGE = "nono-paseo-it";

export const ROOT = "/work/worktrees/agent";
export const PACK = "nolabs-ai/opencode@0.4.2";

export async function docker(...args) {
  const { stdout } = await execFileAsync("docker", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

// `args` is the argv after the container name; `options.user` runs as that user and
// `options.detached` runs without waiting for the command to finish.
export async function dockerExec(name, args, options = {}) {
  const suffix = options.detached ? ["-d"] : [];
  const prefix = options.user ? ["-u", options.user] : [];
  return docker("exec", ...suffix, ...prefix, name, ...args);
}

async function waitFor(operation, label) {
  const deadline = Date.now() + 180_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await operation()) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for ${label}: ${lastError?.message ?? "condition not met"}`);
}

export async function startContainer() {
  await docker("build", "-f", "test/integration/Dockerfile", "-t", IMAGE, "test/integration");
  const name = `nono-paseo-it-${process.pid}-${Date.now()}`;
  await docker("run", "-d", "--name", name, "-p", "127.0.0.1::6767", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", IMAGE);

  await waitFor(async () => {
    await docker("exec", name, "paseo", "daemon", "status");
    return true;
  }, "daemon readiness");

  await docker("cp", "dist", `${name}:/home/paseo/artifact`);
  await docker("cp", "test/integration/fixtures", `${name}:/home/paseo/fixtures`);
  await dockerExec(name, ["node", "/home/paseo/fixtures/setup.mjs"], { user: "paseo" });
  await dockerExec(name, ["nono", "pull", PACK], { user: "paseo" });

  const mapping = (await docker("port", name, "6767/tcp")).trim().split("\n")[0];
  const port = mapping.split(":").pop();
  const ctx = { name, url: `ws://127.0.0.1:${port}/ws`, image: IMAGE };

  await requireRunning(ctx, true);
  await dockerExec(name, ["node", "/home/paseo/fixtures/model-driver.mjs"], { user: "paseo", detached: true });
  return ctx;
}

export async function requireRunning(ctx, install = false) {
  if (install) {
    await dockerExec(ctx.name, ["paseo", "plugin", "install", "/home/paseo/artifact"], { user: "paseo" });
  }
  await waitFor(async () => {
    const listing = await dockerExec(ctx.name, ["paseo", "plugin", "ls", "nono-paseo", "--json"], { user: "paseo" });
    return /"id"\s*:\s*"nono-paseo"/.test(listing) && /"(?:status|state)"\s*:\s*"running"/.test(listing);
  }, "nono-paseo running");
}

export async function stopContainer(ctx) {
  await docker("rm", "-f", ctx.name);
}
```

**Step 4: Run the test to verify it passes**

Run: `pnpm run build && node --test test/integration/transport.test.mjs`
Expected: PASS. The probe reports `cwd` and `PWD` equal to `ROOT`, both TTY flags false, the launch-directory write denied, exact binary round-trip of `00 01 02 41 42 43 ff c3 a9`, and the ungranted sentinel unchanged. If Docker/kernel capability is unavailable or enforcement does not engage, the run FAILS; it must never be turned into a skipped passing assertion.

**Step 5: Commit**

```bash
git add test/integration/Dockerfile test/integration/container.mjs test/integration/fixtures test/integration/transport.test.mjs
git commit -m "test: build disposable nono daemon and verify launch transport"
```
