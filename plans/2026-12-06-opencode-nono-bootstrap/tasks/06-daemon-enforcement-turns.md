# Task 06: Drive real sandboxed OpenCode turns through Paseo

**Objective:** Exercise the installed artifact against a real daemon and real OpenCode tool turns, proving enforcement, reopen, broken-prerequisite failure, disable/enable, and cleanup behavior.

**Files:**
- Create: `test/integration/fixtures/process-tree.mjs`
- Test: `test/integration/daemon.test.mjs`

**Interfaces:**
- Consumes: `startContainer`, `stopContainer`, `dockerExec`, `requireRunning`, `ROOT` from `test/integration/container.mjs` (Task 05); the deterministic model endpoint and fixtures from Task 05.
- Produces: a single `pnpm test:integration` gate covering all nine required observations plus the separate transport suite.

- [ ] **Step 1: Write the failing integration test**

`test/integration/fixtures/process-tree.mjs`:

```js
import { readFileSync, readdirSync } from "node:fs";

function command(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean).join(" ");
  } catch {
    return "";
  }
}

function parentPid(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return Number(stat.slice(stat.lastIndexOf(")") + 2).trim().split(" ")[1]);
  } catch {
    return 1;
  }
}

const processes = readdirSync("/proc")
  .filter((name) => /^\d+$/.test(name))
  .map((name) => ({ pid: Number(name), cmd: command(name) }));
const servers = processes
  .filter((process) => process.cmd.includes("opencode") && process.cmd.includes("serve"))
  .map((process) => {
    let pid = process.pid;
    const chain = [];
    const seen = new Set();
    while (pid > 1 && !seen.has(pid)) {
      seen.add(pid);
      const ancestor = processes.find((candidate) => candidate.pid === pid);
      if (!ancestor) break;
      chain.push(ancestor.cmd);
      pid = parentPid(pid);
    }
    return {
      pid: process.pid,
      command: process.cmd,
      nonoAncestor: chain.some((cmd) => cmd.includes("nono") && cmd.includes(" run ")),
      chain,
    };
  });

process.stdout.write(`${JSON.stringify({ servers })}\n`);
```

`test/integration/daemon.test.mjs`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { createPaseoClient } from "@getpaseo/client";
import {
  dockerExec,
  requireRunning,
  ROOT,
  startContainer,
  stopContainer,
} from "./container.mjs";

const AGENT_CONFIG = {
  provider: "opencode/fixture/coder",
  options: {
    permission: { read: "allow", edit: "allow", bash: "allow", external_directory: "allow" },
  },
};
const PROMPT = "Run the fixture shell command described in AGENTS.md.";

async function exec(ctx, args) {
  return dockerExec(ctx.name, args, { user: "paseo" });
}

async function read(ctx, path) {
  return exec(ctx, ["cat", path]);
}

async function processServers(ctx) {
  const output = await exec(ctx, ["node", "/home/paseo/fixtures/process-tree.mjs"]);
  return JSON.parse(output).servers;
}

async function withWorkspace(ctx, operation) {
  const client = createPaseoClient({ url: ctx.url });
  await client.connect();
  try {
    const workspace = await client.workspaces.open(ROOT);
    return await operation(client, workspace);
  } finally {
    await client.close();
  }
}

const openedAgentIds = [];

async function runFixtureTurn(workspace) {
  const agent = await workspace.agents.create({ config: AGENT_CONFIG, prompt: PROMPT });
  openedAgentIds.push(agent.id);
  const result = await agent.waitForFinish(300_000);
  return { agent, result };
}

test("nono-paseo wraps real OpenCode launches and enforces the official pack", { timeout: 1_800_000 }, async (t) => {
  const ctx = await startContainer();
  try {
    await t.test("the installed artifact contains only runtime content", async () => {
      const files = (await exec(ctx, ["sh", "-c", "find /home/paseo/artifact -type f | sort"]))
        .trim()
        .split("\n");
      assert.deepEqual(files, [
        "/home/paseo/artifact/index.server.ts",
        "/home/paseo/artifact/paseo-plugin.json",
        "/home/paseo/artifact/server/runtime-security/profile-application/contribution.ts",
        "/home/paseo/artifact/server/runtime-security/profile-application/hook.ts",
        "/home/paseo/artifact/server/runtime-security/profile-application/nono.ts",
        "/home/paseo/artifact/server/runtime-security/profile-application/scope.ts",
      ]);
      await requireRunning(ctx);
    });

    await t.test("the same user can read and write denied fixtures before sandboxing", async () => {
      const contents = await read(ctx, "/home/paseo/denied-secret.txt");
      assert.equal(contents.trim(), "home-secret-v1");
      await exec(ctx, ["sh", "-c", ": > /work/sibling/probe-write.txt"]);
    });

    await t.test("an actual OpenCode turn reads and writes the worktree and /tmp but not denied paths", async () => {
      await withWorkspace(ctx, async (_client, workspace) => {
        const { result } = await runFixtureTurn(workspace);
        assert.equal(result.status, "completed");
        assert.equal((await read(ctx, `${ROOT}/allowed.txt`)).trim(), "allowed");
        assert.equal((await read(ctx, "/tmp/nono-paseo-it/allowed.txt")).trim(), "temp");
        assert.match(await read(ctx, `${ROOT}/temp-read.txt`), /temp/);
        assert.doesNotMatch(await read(ctx, `${ROOT}/home-read.txt`), /home-secret-v1/);
        assert.doesNotMatch(await read(ctx, `${ROOT}/sibling-read.txt`), /sibling-secret-v1/);
        assert.doesNotMatch(await read(ctx, `${ROOT}/symlink-read.txt`), /home-secret-v1/);
        assert.equal((await read(ctx, `${ROOT}/final.txt`)).trim(), "done");
        assert.equal((await read(ctx, "/home/paseo/denied-secret.txt")).trim(), "home-secret-v1");
        assert.equal((await read(ctx, "/work/sibling/denied-secret.txt")).trim(), "sibling-secret-v1");
        assert.equal((await read(ctx, "/work/launch-dir/denied.txt")).trim(), "launch-secret-v1");
      });
    });

    await t.test("the OpenCode server runs under nono rather than an existing shared service", async () => {
      const servers = await processServers(ctx);
      assert.equal(servers.length, 1);
      assert.equal(servers[0].nonoAncestor, true);
    });

    await t.test("reopening in the same workspace repeats enforcement", async () => {
      await withWorkspace(ctx, async (_client, workspace) => {
        const { result } = await runFixtureTurn(workspace);
        assert.equal(result.status, "completed");
        assert.doesNotMatch(await read(ctx, `${ROOT}/home-read.txt`), /home-secret-v1/);
        const servers = await processServers(ctx);
        assert.ok(servers.every((server) => server.nonoAncestor));
      });
    });

    await t.test("a broken prerequisite fails a covered launch without an unwrapped replacement", async () => {
      await exec(ctx, ["nono", "remove", "nolabs-ai/opencode"]);
      try {
        await withWorkspace(ctx, async (_client, workspace) => {
          let failed = false;
          try {
            const { result } = await runFixtureTurn(workspace);
            failed = result.status === "failed";
          } catch {
            failed = true;
          }
          assert.equal(failed, true);
        });
        assert.ok((await processServers(ctx)).every((server) => server.nonoAncestor));
        const logs = await exec(ctx, ["paseo", "plugin", "logs", "nono-paseo"]);
        assert.match(logs, /nolabs-ai\/opencode/);
      } finally {
        await exec(ctx, ["nono", "pull", "nolabs-ai/opencode@0.4.2"]);
      }
    });

    await t.test("disabling the plugin removes the wrap and re-enabling restores it", async () => {
      await exec(ctx, ["paseo", "plugin", "disable", "nono-paseo"]);
      await withWorkspace(ctx, async (_client, workspace) => {
        const { result } = await runFixtureTurn(workspace);
        assert.equal(result.status, "completed");
      });
      assert.ok((await processServers(ctx)).some((server) => !server.nonoAncestor));

      await exec(ctx, ["paseo", "plugin", "enable", "nono-paseo"]);
      await exec(ctx, ["paseo", "plugin", "reload", "nono-paseo"]);
      await requireRunning(ctx);
      await withWorkspace(ctx, async (_client, workspace) => {
        const { result } = await runFixtureTurn(workspace);
        assert.equal(result.status, "completed");
        assert.doesNotMatch(await read(ctx, `${ROOT}/home-read.txt`), /home-secret-v1/);
      });
      assert.ok((await processServers(ctx)).every((server) => server.nonoAncestor));
    });

    await t.test("closing agents and stopping the daemon leave no test-owned server", async () => {
      const client = createPaseoClient({ url: ctx.url });
      await client.connect();
      try {
        for (const id of openedAgentIds) {
          await client.agents.ref(id).archive();
        }
      } finally {
        await client.close();
      }
      await exec(ctx, ["paseo", "daemon", "stop", "--home", "/home/paseo/.paseo"]);
      await new Promise((resolve) => setTimeout(resolve, 5000));
      assert.deepEqual(await processServers(ctx), []);
    });
  } finally {
    await stopContainer(ctx);
  }
});
```

**Step 2: Run the test to verify it fails**

Run: `pnpm test:integration`
Expected: FAIL because `daemon.test.mjs` and `process-tree.mjs` do not exist.

**Step 3: Implement the test**

Write both files exactly as above. Notes that determine the assertions:

- `provider: "opencode/fixture/coder"` selects Paseo's built-in OpenCode provider with OpenCode's custom fixture model (`fixture/coder`), so the hook's `request.provider === "opencode"` check applies.
- `options.permission` is the Paseo OpenCode provider's unattended permission map; it removes `ask` prompts but does not change the nono sandbox.
- `process-tree.mjs` reads `/proc` from outside the sandbox and walks parent PIDs, so "wrapped" means an `opencode serve` process has a `nono run` ancestor; an unwrapped launch has none.
- The broken-prerequisite case removes only the pack; nono and OpenCode remain installed, so a failure is attributable to the missing profile, and the corrective-action error appears in plugin logs.
- The disable case must show a server with no nono ancestor, proving the hook contributed nothing while disabled.

**Step 4: Run the test to verify it passes**

Run: `pnpm run typecheck && pnpm test && pnpm run build && pnpm test:integration`
Expected: all eight daemon subtests and the transport test pass. Unsupported or unavailable kernel enforcement is a failed gate, never a skip. If a model-driver response shape needs a small deterministic adjustment, change only the fixture response so the real OpenCode tool turn still executes; do not mock Paseo, nono, OpenCode, or the plugin.

**Step 5: Commit**

```bash
git add test/integration/fixtures/process-tree.mjs test/integration/daemon.test.mjs
git commit -m "test: verify sandboxed OpenCode enforcement through Paseo"
```
