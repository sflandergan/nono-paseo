# Local Images as Build Bases Review Fixes, Round 01

## Review context

- **Reviewed:** [PR #54](https://github.com/sflandergan/nono-paseo/pull/54), `origin/main...3fdfedf`, without local changes.
- **Checked against:** the [spec](../../spec.md), the [plan](../../plan.md), and ADRs 0010 and 0011.
- **Approved:** the operator approved the fixes below, including the split of the feature map.

## Approved findings

- **F1 (medium):** the plugin answers the Docker image mirror channel without limit. A Docker builder that
  sends requests and never reads the answers makes the Paseo daemon's memory grow.
- **F2 (low):** `docs/features/docker-access.md` lists single files instead of packages and entry points.
  The Docker builder also gets its own feature map.
- **F3 (low):** two tests would pass without the Docker image mirror in the start script, or with an
  outdated `sh -c` start script left in place.
- **F4 (low):** `untilAborted` is defined in two modules.

## Fix strategy

Limit the channel where requests are read, so nothing else has to know about it. Move the shared helper
without changing behavior, strengthen the two tests, and restructure the docs last.

## File tree

```text
src/runtime-security/
├─ until-aborted.ts (new)
└─ docker-access/docker-builder/
   ├─ docker-builder-exec.ts (modified)
   ├─ docker-image-mirror.ts (modified)
   └─ docker-image-mirror-channel.ts (modified)

test/runtime-security/docker-access/
├─ fake-docker-image-mirror.ts (modified)
└─ docker-builder/
   ├─ docker-builder-container.test.ts (modified)
   ├─ docker-builder-provisioner.test.ts (modified)
   └─ docker-image-mirror-channel.test.ts (new)

docs/features/
├─ docker-access.md (modified)
├─ docker-builder.md (new)
└─ index.md (modified)

README.md (modified)
```

## Global constraints

- No new dependency, and no change to the shell files in `src/docker/`: a changed start script replaces
  every Docker builder.
- Everything read from the Docker builder is untrusted.
- Commits carry no `Co-Authored-By` line.

## Verification baseline

- After Tasks 01 to 03: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`.
- Before merge: `pnpm build`, then `pnpm test:integration`. CI runs both when the PR is marked ready for
  review.

## Tasks

Run the tasks in order.

| Done | Task | Objective | File |
|---|---|---|---|
| [x] | 01 Limit unread answers on the mirror channel | A Docker builder cannot make the plugin hold unlimited answers or requests | [tasks/01-limit-unread-answers.md](tasks/01-limit-unread-answers.md) |
| [x] | 02 Share `untilAborted` | The helper exists once | [tasks/02-share-until-aborted.md](tasks/02-share-until-aborted.md) |
| [x] | 03 Prove the start script and its replacement | The tests fail when the mirror is missing or an outdated script is kept | [tasks/03-prove-start-script.md](tasks/03-prove-start-script.md) |
| [x] | 04 Split and shorten the feature map | Two short maps cover Docker access and the Docker builder | [tasks/04-split-feature-map.md](tasks/04-split-feature-map.md) |

## Findings and comments

| Finding or comment | Result |
|---|---|
| F1 | Task 01 |
| F2, PR thread 5057985774 | Task 04 |
| F3 | Task 03 |
| F4 | Task 02 |
| PR thread 5058006507: check that the restarted container is a build container | Rejected. `ensureReadyForBuild` provisions first, which checks the image, security options, and start command. Agents cannot change the recorded ID through the proxy. |
| Other 18 open PR threads | No fix. They concern earlier plan versions and were already answered. |
| Deadline signal passed into each step of `docker-image-mirror.ts` | Not in this round: optional improvement. |
| `shutDown` during `ensureReady`, and replacing an agent's mirror, have no direct test | Not in this round: evidence gap; the code handles both. |
| `startExec` is 45 lines without a recorded reason | Not in this round: evidence gap. |
| Integration suite, plugin reload, and macOS check not run | Not a code fix; needed before merge. |
