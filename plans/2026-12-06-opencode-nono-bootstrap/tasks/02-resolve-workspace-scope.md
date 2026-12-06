# Task 02: Resolve and validate workspace scope

**Objective:** Canonicalize the directory a profile application grants and reject an agent working directory that lies outside it.

**Files:**
- Create: `src/runtime-security/profile-application/scope.ts`
- Test: `test/runtime-security/profile-application/scope.test.ts`

**Interfaces:**
- Consumes: `makeTempDir`, `removeTempDir` from `test/support/temp.ts` (Task 01).
- Produces: `WorkspaceScopeRequest`, `WorkspaceScope`, `ScopeError`, and `resolveWorkspaceScope(request): Promise<WorkspaceScope>` with `directory` as a canonical absolute path.

- [ ] **Step 1: Write the failing tests**

```ts
// test/runtime-security/profile-application/scope.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { realpath } from "node:fs/promises";
import { resolveWorkspaceScope, ScopeError } from "../../../src/runtime-security/profile-application/scope.ts";
import { makeTempDir, removeTempDir } from "../../support/temp.ts";

test("grants the canonical worktree directory rather than the source checkout", async () => {
  const base = await makeTempDir("scope-");
  try {
    const source = join(base, "source");
    const worktree = join(base, "worktrees", "agent");
    const alias = join(base, "alias-to-worktree");
    await mkdir(join(worktree, "sub"), { recursive: true });
    await mkdir(source, { recursive: true });
    await symlink(worktree, alias);

    const scope = await resolveWorkspaceScope({
      workspaceDirectory: alias,
      requestedCwd: join(worktree, "sub"),
    });

    assert.equal(scope.directory, await realpath(worktree));
    assert.notEqual(scope.directory, source);
  } finally {
    await removeTempDir(base);
  }
});

test("grants the canonical local project directory when the agent has a workspace", async () => {
  const base = await makeTempDir("scope-");
  try {
    const project = join(base, "project");
    await mkdir(project, { recursive: true });
    const scope = await resolveWorkspaceScope({ workspaceDirectory: project, requestedCwd: project });
    assert.equal(scope.directory, await realpath(project));
  } finally {
    await removeTempDir(base);
  }
});

test("grants the requested working directory for an agent without a workspace", async () => {
  const base = await makeTempDir("scope-");
  try {
    const standalone = join(base, "standalone");
    await mkdir(standalone, { recursive: true });
    const scope = await resolveWorkspaceScope({ workspaceDirectory: null, requestedCwd: standalone });
    assert.equal(scope.directory, await realpath(standalone));
  } finally {
    await removeTempDir(base);
  }
});

test("rejects an agent directory outside its attached workspace", async () => {
  const base = await makeTempDir("scope-");
  try {
    const workspace = join(base, "workspace");
    const elsewhere = join(base, "elsewhere");
    await mkdir(workspace, { recursive: true });
    await mkdir(elsewhere, { recursive: true });

    await assert.rejects(
      resolveWorkspaceScope({ workspaceDirectory: workspace, requestedCwd: elsewhere }),
      (error: unknown) => {
        assert.ok(error instanceof ScopeError);
        assert.match(error.message, new RegExp(`outside workspace directory .*${elsewhere.split("/").pop()}`));
        return true;
      },
    );
  } finally {
    await removeTempDir(base);
  }
});

test("rejects an agent directory that reaches outside through a workspace symlink", async () => {
  const base = await makeTempDir("scope-");
  try {
    const workspace = join(base, "workspace");
    const secretDir = join(base, "secret");
    await mkdir(workspace, { recursive: true });
    await mkdir(secretDir, { recursive: true });
    await symlink(secretDir, join(workspace, "escape"));

    await assert.rejects(
      resolveWorkspaceScope({ workspaceDirectory: workspace, requestedCwd: join(workspace, "escape") }),
      ScopeError,
    );
  } finally {
    await removeTempDir(base);
  }
});

test("reports a missing workspace directory with the failed path", async () => {
  await assert.rejects(
    resolveWorkspaceScope({ workspaceDirectory: "/no/such/workspace", requestedCwd: "/no/such/workspace" }),
    (error: unknown) => {
      assert.ok(error instanceof ScopeError);
      assert.match(error.message, /Cannot resolve workspace directory \/no\/such\/workspace/);
      return true;
    },
  );
});
```

**Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/profile-application/scope.test.ts`
Expected: FAIL because `scope.ts` does not exist.

**Step 3: Write the minimal implementation**

```ts
// src/runtime-security/profile-application/scope.ts
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

export interface WorkspaceScopeRequest {
  readonly workspaceDirectory: string | null;
  readonly requestedCwd: string;
}

export interface WorkspaceScope {
  /** Canonical absolute directory supplied to nono as the workdir and the read/write grant. */
  readonly directory: string;
}

export class ScopeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ScopeError";
  }
}

export async function resolveWorkspaceScope(request: WorkspaceScopeRequest): Promise<WorkspaceScope> {
  const candidate = request.workspaceDirectory ?? request.requestedCwd;
  if (!isAbsolute(candidate)) {
    throw new ScopeError(`Workspace scope must be an absolute directory, got ${JSON.stringify(candidate)}.`);
  }
  const directory = await canonicalDirectory(candidate, "workspace directory");

  if (!isAbsolute(request.requestedCwd)) {
    throw new ScopeError(
      `Requested working directory must be absolute, got ${JSON.stringify(request.requestedCwd)}.`,
    );
  }
  const requested = await canonicalDirectory(request.requestedCwd, "requested working directory");
  if (!isWithin(directory, requested)) {
    throw new ScopeError(
      `Requested working directory ${requested} is outside workspace directory ${directory}.`,
    );
  }
  return { directory };
}

async function canonicalDirectory(path: string, label: string): Promise<string> {
  try {
    const resolved = await realpath(path);
    return isAbsolute(resolved) ? resolved : resolve(resolved);
  } catch (error) {
    throw new ScopeError(`Cannot resolve ${label} ${path}.`, { cause: error });
  }
}

function isWithin(scope: string, target: string): boolean {
  if (scope === target) return true;
  const suffix = relative(scope, target);
  return suffix !== "" && !suffix.startsWith("..") && !isAbsolute(suffix);
}
```

`realpath` resolves symlinks before the containment check, so a workspace symlink cannot turn an ungranted target into the granted scope. The plugin only canonicalizes and validates; nono and the OS enforce access through symlinks.

**Step 4: Run the tests to verify they pass**

Run: `node --test test/runtime-security/profile-application/scope.test.ts && pnpm run typecheck && pnpm test`
Expected: all six scope tests pass; typecheck and the full unit gate pass.

**Step 5: Commit**

```bash
git add src/runtime-security/profile-application/scope.ts test/runtime-security/profile-application/scope.test.ts
git commit -m "feat: resolve and validate workspace scope for profile application"
```
