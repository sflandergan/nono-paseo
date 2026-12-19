# Task 03 — Clear up test wording

**Objective:** Every test touched here states the situation and the behavior the system shows. No
new tests are added and no assertion changes.

**Feedback:** 4989026000, 4989027158, 4989028749, 4989044862, 4989052960, 4989054643, 4989062057,
4989070235, 4989073794, 4989085302, 4989088346.

## Context

Find each test by its current name (line numbers moved after tasks 01 and 02). Change only the
string passed to `test(...)`, except for the one split noted below. All paths are under
`test/runtime-security/`.

## Names the operator suggested (apply verbatim)

| File | Current name | New name |
|---|---|---|
| `docker-access/docker-builder/docker-builder-provisioner.test.ts` | `three simultaneous builds create the Docker builder once` | `simultaneous builds create the Docker builder once` |
| `docker-access/docker-builder/docker-builders.test.ts` | `provisioning the Docker builder fails with the reason when the Docker daemon is unavailable` | `provisioning the Docker builder fails when the Docker daemon is unavailable` |
| `docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts` | `an inspect that cannot prepare the Docker builder is answered 500 with the reason` | `an inspect that cannot prepare the Docker builder is answered 500` |
| `docker-access/request-policy/container-create-policy.test.ts` | `an agent cannot give its container seccomp unconfined, which only the plugin gives its Docker builder` | `an agent cannot give its container seccomp unconfined` |
| `profile-application/apply-profile.test.ts` | `a supplied buildx builder definition adds its read-write grant and variables and no legacy-builder switch` | `a supplied buildx builder definition adds its read-write grant and variables` |
| `plugin-entrypoint.test.ts` | `a launch whose buildx builder definition cannot be written keeps the legacy builder and gains no buildx grant` | `a launch whose buildx builder definition cannot be written sets the legacy builder flag` |

## Reworded tests

| File | Current name | New name |
|---|---|---|
| `docker-access/docker-builder/docker-builder-provisioner.test.ts` | `an agent without a Docker builder gets one pulled, created, recorded, and started` | `the first build of an agent pulls the pinned image, then creates, records, and starts its Docker builder` |
| `docker-access/docker-builder/docker-builder-provisioner.test.ts` | `a recorded Docker builder that is stopped is started without creating another` | `a stopped recorded Docker builder is started again and no second one is created` |
| `docker-access/docker-builder/docker-builders.test.ts` | `a failed background pull is reported and not thrown` | `a background image pull the daemon refuses is logged as a warning` |
| `docker-access/agent-docker-objects-file.test.ts` | `a file saved before Docker builders existed loads with no Docker builder` | `a Docker objects file written before Docker builders existed loads with no Docker builder` |

## Split

In `docker-access/docker-builder/docker-builders.test.ts` split
`"at plugin start a running Docker builder is stopped once idle and a stopped one gets no stop request"`
into two tests that each use their own fixture and seed only their own container:

- `"at plugin start a running Docker builder is stopped once idle"`: seed the running builder,
  call `startIdleWatchdog`, wait with `eventually` until it stops, assert exactly one stop request.
- `"at plugin start a stopped Docker builder gets no stop request"`: seed the stopped builder,
  call `startIdleWatchdog`, wait `IDLE_MS * 2`, assert zero stop requests.

## Files

- Test: the six files named in the tables above.

## Steps

- [x] Apply the renames and the split.
- [x] **Run**
  `node --test test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts test/runtime-security/docker-access/docker-builder/docker-builders.test.ts test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts test/runtime-security/docker-access/request-policy/container-create-policy.test.ts test/runtime-security/docker-access/agent-docker-objects-file.test.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/plugin-entrypoint.test.ts`
  and `pnpm run typecheck`. Expected: all pass with the same number of tests as before plus one
  (the split).
- [x] **Commit:** `Name Docker builder tests by the situation and the behavior they prove`.
