# Task 04: Apply the profile wrap to OpenCode launches

**Objective:** Register the server hook so only built-in OpenCode opens receive the nono profile wrap, preserving all other launch fields and returning a cleanup remover.

**Files:**
- Create: `src/runtime-security/profile-application/hook.ts`
- Create: `src/runtime-security/profile-application/contribution.ts`
- Modify: `src/index.ts` → replace with `src/index.server.ts` (use `git rm src/index.ts`)
- Test: `test/runtime-security/profile-application/hook.test.ts`
- Test: `test/runtime-security/profile-application/entry.test.ts`

**Interfaces:**
- Consumes: `resolveWorkspaceScope` (Task 02), `findNonoExecutable`, `assertProfileUsable`, `buildLaunchWrap`, `PrerequisiteError` (Task 03), `buildArtifact` (Task 01).
- Produces: `OPENCODE_PROVIDER`, `WorkspaceDirectoryReader`, `readWorkspaceDirectory`, `ProfileApplicationDependencies`, `createOpenBeforeHandler`, `buildDependencies`, and `contribute(server): () => void`; the built artifact's default export is `contribute`.

- [ ] **Step 1: Write the failing hook tests**

```ts
// test/runtime-security/profile-application/hook.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { PluginSessionOpenRequest, PluginHookContext } from "@getpaseo/plugin/server";
import {
  createOpenBeforeHandler,
  readWorkspaceDirectory,
  type ProfileApplicationDependencies,
} from "../../../src/runtime-security/profile-application/hook.ts";
import { PrerequisiteError } from "../../../src/runtime-security/profile-application/nono.ts";
import { makeTempDir, removeTempDir } from "../../support/temp.ts";

function request(overrides: Partial<PluginSessionOpenRequest> = {}): PluginSessionOpenRequest {
  return {
    agentId: "agent-123",
    workspaceId: "workspace-456",
    provider: "opencode",
    cwd: "/work/agent",
    reason: "create",
    purpose: "interactive",
    title: null,
    background: false,
    labels: {},
    metadata: {},
    tools: [],
    env: { KEEP: "yes" },
    mcpServers: {},
    ...overrides,
  };
}

function context(): PluginHookContext {
  return {
    paseo: {} as PluginHookContext["paseo"],
    signal: new AbortController().signal,
  };
}

type WrappedRequest = PluginSessionOpenRequest & { wrap: readonly string[] };

function wrapped(result: unknown): WrappedRequest {
  assert.ok(result && typeof result === "object" && "wrap" in result);
  return result as WrappedRequest;
}

test("wraps an OpenCode creation open with the official profile prefix and preserves request fields", async () => {
  const base = await makeTempDir("hook-");
  try {
    const workspace = join(base, "worktree");
    await mkdir(workspace, { recursive: true });
    const handler = createOpenBeforeHandler(dependencies(workspace));

    const result = await handler({ request: request({ cwd: workspace }) }, context());

    const value = wrapped(result);
    assert.deepEqual(value.wrap, [
      "/usr/bin/nono",
      "run",
      "--silent",
      "--profile",
      "nolabs-ai/opencode",
      "--workdir",
      workspace,
      "--allow",
      workspace,
      "--allow",
      "/tmp",
      "--",
    ]);
    assert.equal(value.agentId, "agent-123");
    assert.equal(value.reason, "create");
    assert.deepEqual(value.env, { KEEP: "yes" });
    assert.deepEqual(value.labels, {});
  } finally {
    await removeTempDir(base);
  }
});

test("wraps background, resume, refresh, import, and history OpenCode opens with the same prefix", async () => {
  const base = await makeTempDir("hook-");
  try {
    const workspace = join(base, "worktree");
    await mkdir(workspace, { recursive: true });
    const handler = createOpenBeforeHandler(dependencies(workspace));
    const scenarios = [
      { background: true, reason: "create", purpose: "interactive" },
      { background: false, reason: "resume", purpose: "interactive" },
      { background: false, reason: "refresh", purpose: "interactive" },
      { background: false, reason: "import", purpose: "interactive" },
      { background: false, reason: "resume", purpose: "history" },
    ] as const;

    for (const scenario of scenarios) {
      const result = await handler({ request: request({ cwd: workspace, ...scenario }) }, context());
      assert.equal(wrapped(result).wrap[3], "nolabs-ai/opencode");
      assert.equal(wrapped(result).wrap[5], workspace);
    }
  } finally {
    await removeTempDir(base);
  }
});

test("leaves a non-OpenCode open unchanged without checking prerequisites", async () => {
  let checks = 0;
  const handler = createOpenBeforeHandler(
    dependencies("/work/agent", {
      findNonoExecutable: async () => {
        checks++;
        return "/usr/bin/nono";
      },
    }),
  );

  const result = await handler({ request: request({ provider: "codex" }) }, context());

  assert.equal(result, undefined);
  assert.equal(checks, 0);
});

test("refuses a conflicting launch wrap already set for the session", async () => {
  const base = await makeTempDir("hook-");
  try {
    const workspace = join(base, "worktree");
    await mkdir(workspace, { recursive: true });
    const handler = createOpenBeforeHandler(dependencies(workspace));

    await assert.rejects(
      handler({ request: request({ cwd: workspace, wrap: ["/other/runner", "--profile", "x"] }) }, context()),
      /different launch wrap is already set/,
    );
  } finally {
    await removeTempDir(base);
  }
});

test("keeps the wrap when the launch mentions an existing OpenCode server", async () => {
  const base = await makeTempDir("hook-");
  try {
    const workspace = join(base, "worktree");
    await mkdir(workspace, { recursive: true });
    const handler = createOpenBeforeHandler(dependencies(workspace));

    const result = await handler(
      { request: request({ cwd: workspace, env: { OPENCODE_SERVER: "http://127.0.0.1:4096" } }) },
      context(),
    );

    assert.equal(wrapped(result).wrap[0], "/usr/bin/nono");
    assert.deepEqual(wrapped(result).env, { OPENCODE_SERVER: "http://127.0.0.1:4096" });
  } finally {
    await removeTempDir(base);
  }
});

test("rejects an agent directory outside the attached workspace", async () => {
  const base = await makeTempDir("hook-");
  try {
    const workspace = join(base, "workspace");
    const elsewhere = join(base, "elsewhere");
    await mkdir(workspace, { recursive: true });
    await mkdir(elsewhere, { recursive: true });
    const handler = createOpenBeforeHandler(dependencies(workspace));

    await assert.rejects(
      handler({ request: request({ cwd: elsewhere }) }, context()),
      /outside workspace directory/,
    );
  } finally {
    await removeTempDir(base);
  }
});

test("reports a missing nono executable with the install corrective action", async () => {
  const handler = createOpenBeforeHandler(
    dependencies("/work/agent", {
      findNonoExecutable: async () => {
        throw new PrerequisiteError("nono was not found on the daemon PATH.");
      },
    }),
  );
  await assert.rejects(
    handler({ request: request() }, context()),
    /nono was not found on the daemon PATH/,
  );
});

test("reports an unusable official profile with the pack pull corrective action", async () => {
  const handler = createOpenBeforeHandler(
    dependencies("/work/agent", {
      assertProfileUsable: async () => {
        throw new PrerequisiteError("The official nono profile nolabs-ai/opencode is missing or unusable. Install it with: nono pull nolabs-ai/opencode@0.4.2.");
      },
    }),
  );
  await assert.rejects(
    handler({ request: request() }, context()),
    /nono pull nolabs-ai\/opencode@0\.4\.2/,
  );
});

test("passes the hook abort signal to the profile check", async () => {
  let observed: AbortSignal | undefined;
  const hookContext = context();
  const handler = createOpenBeforeHandler(
    dependencies("/work/agent", {
      assertProfileUsable: async (_nono: string, signal?: AbortSignal) => {
        observed = signal;
      },
    }),
  );

  await handler({ request: request() }, hookContext);

  assert.equal(observed, hookContext.signal);
});

function dependencies(
  directory: string,
  overrides: Partial<ProfileApplicationDependencies> = {},
): ProfileApplicationDependencies {
  return {
    readWorkspaceDirectory: async () => directory,
    findNonoExecutable: async () => "/usr/bin/nono",
    assertProfileUsable: async () => {},
    pathEnv: "/usr/bin",
    ...overrides,
  };
}
```

`entry.test.ts`:

```ts
// test/runtime-security/profile-application/entry.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import entry from "../../../src/index.server.ts";

test("the required server entry registers the agent-open hook and returns its remover", () => {
  let registeredName: string | undefined;
  let removed = false;
  const server = {
    addHook(name: string, _handler: unknown) {
      registeredName = name;
      return () => {
        removed = true;
      };
    },
  } as unknown as PluginServerContext;

  const cleanup = entry(server);

  assert.equal(registeredName, "agent.open.before");
  assert.equal(typeof cleanup, "function");
  cleanup();
  assert.equal(removed, true);
});
```

**Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/profile-application/hook.test.ts test/runtime-security/profile-application/entry.test.ts`
Expected: FAIL because the hook, contribution, and `src/index.server.ts` do not exist.

**Step 3: Write the minimal implementation**

`src/runtime-security/profile-application/hook.ts`:

```ts
import type {
  PluginHookContext,
  PluginHookResult,
  PluginLaunchWrap,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import { assertProfileUsable, buildLaunchWrap, findNonoExecutable } from "./nono.ts";
import { resolveWorkspaceScope } from "./scope.ts";

export const OPENCODE_PROVIDER = "opencode";

export interface WorkspaceDirectoryReader {
  readonly workspaces: {
    ref(id: string): { refresh(): Promise<{ readonly directory: string } | null> };
  };
}

export interface ProfileApplicationDependencies {
  readonly readWorkspaceDirectory: (reader: WorkspaceDirectoryReader, workspaceId: string) => Promise<string>;
  readonly findNonoExecutable: (pathEnv: string | undefined) => Promise<string>;
  readonly assertProfileUsable: (nonoExecutable: string, signal: AbortSignal) => Promise<void>;
  readonly pathEnv: string | undefined;
}

export async function readWorkspaceDirectory(
  reader: WorkspaceDirectoryReader,
  workspaceId: string,
): Promise<string> {
  const workspace = await reader.workspaces.ref(workspaceId).refresh();
  if (workspace === null) {
    throw new Error(`Workspace ${workspaceId} is no longer available; cannot derive the profile application scope.`);
  }
  if (typeof workspace.directory !== "string" || workspace.directory.length === 0) {
    throw new Error(`Workspace ${workspaceId} has no directory; cannot derive the profile application scope.`);
  }
  return workspace.directory;
}

export function createOpenBeforeHandler(deps: ProfileApplicationDependencies) {
  return async (
    { request }: { request: PluginSessionOpenRequest },
    context: PluginHookContext,
  ): Promise<PluginHookResult<"agent.open.before">> => {
    if (request.provider !== OPENCODE_PROVIDER) return;

    const workspaceDirectory =
      request.workspaceId === null
        ? null
        : await deps.readWorkspaceDirectory(context.paseo, request.workspaceId);
    const { directory } = await resolveWorkspaceScope({ workspaceDirectory, requestedCwd: request.cwd });
    const nonoExecutable = await deps.findNonoExecutable(deps.pathEnv);
    await deps.assertProfileUsable(nonoExecutable, context.signal);
    const wrap: PluginLaunchWrap = buildLaunchWrap({ nonoExecutable, workspaceDirectory: directory });

    if (request.wrap !== undefined && !sameWrap(request.wrap, wrap)) {
      throw new Error(
        "A different launch wrap is already set for this OpenCode session; refusing to replace it with the nono profile application wrap.",
      );
    }
    return { ...request, wrap };
  };
}

function sameWrap(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}
```

The handler never inspects the harness command or server configuration and never drops the wrap: an incompatible existing-server setup surfaces as a failed launch, as required. Only `wrap` is added; every other request field is returned unchanged.

`src/runtime-security/profile-application/contribution.ts`:

```ts
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createOpenBeforeHandler, readWorkspaceDirectory, type ProfileApplicationDependencies } from "./hook.ts";
import { assertProfileUsable, findNonoExecutable } from "./nono.ts";

export function buildDependencies(pathEnv: string | undefined): ProfileApplicationDependencies {
  return { readWorkspaceDirectory, findNonoExecutable, assertProfileUsable, pathEnv };
}

export function contribute(server: PluginServerContext): () => void {
  return server.addHook("agent.open.before", createOpenBeforeHandler(buildDependencies(process.env.PATH)));
}
```

`src/index.server.ts`:

```ts
export { contribute as default } from "./runtime-security/profile-application/contribution.ts";
```

Remove the old empty source entry with `git rm src/index.ts`; Paseo requires `index.server.ts` and rejects a directory that still has only `index.ts`.

**Step 4: Run verification**

Run: `node --test test/runtime-security/profile-application/hook.test.ts test/runtime-security/profile-application/entry.test.ts && pnpm run typecheck && pnpm test && pnpm run build`
Expected: all ten tests pass; typecheck and the unit gate pass; `dist/` contains `paseo-plugin.json`, `index.server.ts`, and `server/runtime-security/profile-application/contribution.ts`, `hook.ts`, `nono.ts`, `scope.ts`.

**Step 5: Commit**

```bash
git rm src/index.ts
git add src/index.server.ts src/runtime-security/profile-application/hook.ts src/runtime-security/profile-application/contribution.ts test/runtime-security/profile-application/hook.test.ts test/runtime-security/profile-application/entry.test.ts
git commit -m "feat: apply the nono profile wrap to OpenCode launches"
```
