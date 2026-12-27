# Local Images as Build Bases Review Fixes, Round 02

## Review context

- **Reviewed:** [PR #54](https://github.com/sflandergan/nono-paseo/pull/54), `origin/main...ec78fd4`, without local changes.
- **Checked against:** the [spec](../../spec.md), the [plan](../../plan.md), and ADRs 0010 and 0011.
- **Approved:** the operator approved this exact fix set and requested round 02 under this directory. The
  approved decisions are: fix F1 in this round by filtering the mirror's own address in the plugin and
  `start.sh`; apply the full test fixes; split the plugin-close test into close and reopen; rename
  `keepOnlyImageCopies` to `deleteImageCopiesExcluding`; name the concurrency test
  `the plugin runs at most 64 image requests in parallel`.
- **Feedback:** PR threads U1–U11 are covered by F1–F12. The 18 outdated PR threads were verified
  answered and remain outside this round.

## Approved findings

- **F1 (medium):** a daemon image whose Docker registry host is the mirror's own address
  (`127.0.0.1:39514`) makes `start.sh` write two `[registry."127.0.0.1:39514"]` tables into
  `buildkitd.toml`, so `rootlesskit buildkitd --config ...` fails on the next builder start or restart.
- **F2 (low):** `ChannelRoomWait` and `waitForChannelRoom` are unclear names. Rename them to
  `RequestLoopWait` and `waitUntilRequestLoopResumes`.
- **F3 (low):** `keepOnlyImageCopies` is renamed to `deleteImageCopiesExcluding`.
- **F4 (low):** the Docker builder container creation test mixes create-request configuration and start
  script assertions; split it into two focused tests.
- **F5 (low):** the plugin-close mirror-channel test is unclear; split it into closing and not reopening.
- **F6 (low):** the restart-postponement test description is weak; name the open agent exec connection
  and the new Docker registry host.
- **F7 (low):** the unread-answers channel test intent is unclear; state the request-reading limit.
- **F8 (low):** the held-back-requests test does not assert that requests were held back; add the bound.
- **F9 (low):** the 65th-request test is sloppy; replace it with the 65 `ask()` concurrency test titled
  `the plugin runs at most 64 image requests in parallel`.
- **F10 (low):** the closed-while-waiting channel test intent is unclear; state the close outcome and
  check that no channel remains open.
- **F11 (low):** the malformed-request test uses unobserved side effects and misses the
  daemon-not-called assertion; split it and assert invalid names never reach the daemon.
- **F12 (low):** the image-list test's “2 names” title is unclear; describe both tags and the untagged
  image and assert the exact map.

## Fix strategy

Fix the production address collision and naming first, then restructure the tests so each test name
states its trigger and expected behavior and its assertions prove it. Keep all other behavior and the
unrelated shell scripts unchanged.

## File tree

```text
src/
├─ docker/docker-image-mirror/
│  └─ start.sh (modified)
└─ runtime-security/docker-access/docker-builder/
   ├─ docker-image-mirror.ts (modified)
   ├─ docker-image-mirror-channel.ts (modified)
   └─ docker-image-mirror-scripts.ts (modified)

test/runtime-security/docker-access/
├─ docker-image-lookup.test.ts (modified)
└─ docker-builder/
   ├─ docker-builder-container.test.ts (modified)
   ├─ docker-builders.test.ts (modified)
   ├─ docker-image-mirror-channel.test.ts (modified)
   └─ docker-image-mirror.test.ts (modified)
```

## Global constraints

- No new dependency.
- Only the fixes in this round are in scope: the 18 outdated PR threads, the optional `docker-image-copy.test.ts` title, and verification gaps remain outside.
- Changing `start.sh` changes the Docker builder's start command; existing Docker builders are replaced at next provisioning and lose their build cache (ADR 0011).
- Everything read from the Docker builder is untrusted; do not weaken name, line-length, or concurrency assertions.
- Keep each test at the lowest layer that observes the behavior; do not add production code for test-only tasks.
- Commits carry no `Co-Authored-By` line.

## Verification baseline

- After Tasks 01–03: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`.
- After Tasks 04–07: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`.
- Before merge: `pnpm build`, then `pnpm test:integration` (CI runs it when the PR is ready for review).

## Tasks

Run the tasks in order.

| Done | Task | Objective | File |
|---|---|---|---|
| [x] | 01 Exclude the mirror's own address from mirrored hosts | An image named on the mirror's own address adds no mirror configuration or restart and no duplicate TOML table | [tasks/01-exclude-mirror-address-hosts.md](tasks/01-exclude-mirror-address-hosts.md) |
| [x] | 02 Rename the channel wait state | The channel wait state and helper state what they are | [tasks/02-rename-channel-wait.md](tasks/02-rename-channel-wait.md) |
| [x] | 03 Rename image copy removal | `deleteImageCopiesExcluding` names the action it performs | [tasks/03-rename-delete-image-copies-excluding.md](tasks/03-rename-delete-image-copies-excluding.md) |
| [x] | 04 Split the Docker builder container test | Create-request configuration and start-script behavior are separate focused tests | [tasks/04-split-container-creation-test.md](tasks/04-split-container-creation-test.md) |
| [x] | 05 Clarify Docker builders channel tests | Plugin-close and restart-postponement tests clearly state their behavior | [tasks/05-clarify-docker-builders-tests.md](tasks/05-clarify-docker-builders-tests.md) |
| [x] | 06 Strengthen channel limit tests | The channel tests clearly state and prove unread-answer backpressure, the 64-request limit, and close-while-waiting | [tasks/06-strengthen-channel-limit-tests.md](tasks/06-strengthen-channel-limit-tests.md) |
| [x] | 07 Clarify request validation and image-list tests | Malformed-request tests avoid unobserved side effects and prove invalid names never reach the daemon; lookup test title states its behavior | [tasks/07-clarify-request-and-image-list-tests.md](tasks/07-clarify-request-and-image-list-tests.md) |

## Findings and comments

| Finding or comment | Result |
|---|---|
| F1 | Task 01 |
| U1 / F2 | Task 02 |
| U2 / F3 | Task 03 |
| U3 / F4 | Task 04 |
| U4 / F5 | Task 05 |
| U5 / F6 | Task 05 |
| U6 / F7 | Task 06 |
| U7 / F8 | Task 06 |
| U8 / F9 | Task 06 |
| U9 / F10 | Task 06 |
| U10 / F11 | Task 07 |
| U11 / F12 | Task 07 |
| 18 outdated PR threads | No fix. They concern earlier plan versions and were already answered; verified against the current tree. |
| Optional `docker-image-copy.test.ts:41` title reword | Not in this round: optional improvement, not approved. |
| Integration suite, manual macOS check, `startExec` 44-line decomposition reason, `shutDown` during `ensureReady`, replacing an agent's mirror | Not code fixes; remain verification/evidence gaps, with integration scheduled for CI before merge. |
