# Task 5: Daemon answer helpers

**Objective:** Replace inline status numbers in this PR's code with named checks, and name the SELinux lookup for its question (F9, F21).

**Dependencies:** task 1 (imports of `isJsonObject`).

**Files** (under `src/runtime-security/docker-access/` unless stated)

- Create: `docker-daemon-answer.ts`, `test/runtime-security/docker-access/docker-daemon-answer.test.ts`
- Modify: `docker-daemon-selinux.ts`, `docker-workspace-mounts/docker-workspace-volume-provisioning.ts`
- Modify: `docker-daemon-proxy/docker-workspace-mount-replies.ts`, `docker-daemon-proxy/docker-workspace-mount-requests.ts`

`DockerDaemonAnswer` in `docker-daemon-client.ts` does not change. Do not convert `docker-builder/`, `docker-object-resolution.ts`, or `agent-docker-objects-removal.ts`; issue #47 covers them and will use `isConflict`.

## Steps

- [ ] Create the test:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  isConflict,
  isCreated,
  isNotFound,
  isOk,
} from "../../../src/runtime-security/docker-access/docker-daemon-answer.ts";
import type { DockerDaemonAnswer } from "../../../src/runtime-security/docker-access/docker-daemon-client.ts";

/** Named outcomes of Docker daemon answers. */

const CHECKS = [
  [isOk, 200],
  [isCreated, 201],
  [isNotFound, 404],
  [isConflict, 409],
] as const;

function answered(status: number): DockerDaemonAnswer {
  return { reachable: true, status, headers: {}, json: null };
}

test("each named outcome recognises only its own HTTP status", () => {
  for (const [check, expected] of CHECKS) {
    for (const [, status] of CHECKS) {
      assert.equal(check(answered(status)), status === expected, `${check.name} ${status}`);
    }
  }
});

test("a daemon that did not answer has none of the named outcomes", () => {
  for (const [check] of CHECKS) {
    assert.equal(check({ reachable: false, reason: "refused" }), false, check.name);
  }
});
```

- [ ] Run `node --test test/runtime-security/docker-access/docker-daemon-answer.test.ts`. It fails, because the module does not exist.
- [ ] Create `docker-daemon-answer.ts`:

```ts
import type { DockerDaemonAnswer } from "./docker-daemon-client.ts";

/** Names the outcomes of a Docker daemon answer; a daemon that did not answer has none of them. */

export function isOk(answer: DockerDaemonAnswer): answer is AnswerWithStatus<200> {
  return answer.reachable && answer.status === 200;
}

export function isCreated(answer: DockerDaemonAnswer): answer is AnswerWithStatus<201> {
  return answer.reachable && answer.status === 201;
}

export function isNotFound(answer: DockerDaemonAnswer): answer is AnswerWithStatus<404> {
  return answer.reachable && answer.status === 404;
}

export function isConflict(answer: DockerDaemonAnswer): answer is AnswerWithStatus<409> {
  return answer.reachable && answer.status === 409;
}

/**
 * An answer with this HTTP status. The literal status keeps other answered statuses possible when
 * a check is false.
 */
type AnswerWithStatus<Status extends number> = Extract<
  DockerDaemonAnswer,
  { readonly reachable: true }
> & { readonly status: Status };
```

- [ ] Use the helpers:
  - `docker-workspace-volume-provisioning.ts`: `if (isOk(existing))`, `if (!isNotFound(existing))`, `if (!isCreated(created))`
  - `docker-daemon-selinux.ts`: `if (!isOk(answer) || !isJsonObject(answer.json)) return null;`
  - `requestedMounts` in `docker-workspace-mount-replies.ts`: `if (!isOk(answer) || !isJsonObject(answer.json)) return undefined;`
- [ ] Rename `readDaemonSelinux` to `daemonUsesSelinux` and update `docker-workspace-mount-requests.ts`.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0. `grep -rn "readDaemonSelinux" src` prints nothing.
- [ ] Commit the changed files:

```text
Name the Docker daemon answers workspace mounts depend on (#24)
```
