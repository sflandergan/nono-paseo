# 05 — Container create mounts

**Objective:** A container create may mount a subpath of one of the agent's own volumes, accepts
only known tmpfs options, and completes its anonymous volume names through a callback that cannot
receive the wrong number of names.

**Branch:** `feature/14-docker-access`.

**Findings:** D6 (thread 4921006685), O1, F12 (thread 4920880054).

**Dependencies:** tasks 01–04.

**Files (modify):**
- `src/runtime-security/docker-access/request-policy/route-policies/container-create/mount-fields.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/container-create/host-config-fields.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/container-create/anonymous-volumes.ts`
- `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts` (`BodyNeedingVolumeNames`)
- `src/runtime-security/docker-access/docker-daemon-proxy.ts` (`reserveAnonymousVolumeNames`)
- `test/runtime-security/docker-access/request-policy/container-create-policy.test.ts`
- `test/runtime-security/docker-access/request-policy/anonymous-volumes.test.ts`
- `test/runtime-security/docker-access/request-policy/docker-cli-requests.test.ts` (new capture
  cases, if needed)

## D6 — Subpath on the agent's own volumes

Today `mountFields.VolumeOptions.Subpath` is `mustBeEmpty` (`mount-fields.ts:30`). Operator
decision: allow it. Research (recorded in the round plan): moby
`daemon/volume/safepath/join_linux.go` opens the volume directory with `O_NOFOLLOW` and the
subpath with `openat2(…, RESOLVE_BENEATH | RESOLVE_NO_MAGICLINKS | RESOLVE_NO_SYMLINKS)`, then
bind-mounts the opened file descriptor into a private temporary mountpoint, so neither a symlink
nor a later swap can lead out of the volume. Subpath exists from Docker Engine 26.0.

- `Subpath: text`. `mountEntry` already requires a `Source` to be one of the agent's volumes, and
  a mount without `Source` becomes a generated agent volume, so no extra ownership rule is needed.
- Add a comment at the field: "Docker resolves Subpath beneath the volume without following
  symlinks and mounts the opened directory (moby `safepath`), and the volume must be the agent's
  own, so a subpath cannot reach host files."

## O1 — Listed tmpfs options only

Today `HostConfig.Tmpfs` (`host-config-fields.ts:54`) and `Mounts[].TmpfsOptions.Options`
(`mount-fields.ts:32-36`) are `unrestricted`. Accept only these tmpfs options:
- flags: `rw`, `ro`, `exec`, `noexec`, `suid`, `nosuid`, `dev`, `nodev`, `tmpcopyup`,
  `notmpcopyup`;
- `key=value`: `size`, `mode`, `uid`, `gid`, `nr_inodes`, `nr_blocks`.

First confirm the shapes with the Docker CLI capture in `docker-cli-requests.test.ts`:
`docker run --tmpfs /scratch:rw,noexec,size=64m …` and
`docker run --mount type=tmpfs,destination=/scratch,tmpfs-size=64m,tmpfs-mode=1770 …`. Add only
options a real client sends or the list above names.

- `HostConfig.Tmpfs`: an object whose keys are absolute container paths and whose values are
  strings of comma-separated listed options (empty string allowed). Deny otherwise — forbidden,
  `tmpfs option "<option>" is not allowed` or `tmpfs target "<key>" must be an absolute container
  path`.
- `TmpfsOptions.Options`: an array of arrays; a 1-item array is a listed flag, a 2-item array is a
  listed key with a string value. Deny otherwise with the same option reason.
- Put the option list and its check in `container-create/tmpfs-fields.ts` (header: "The tmpfs
  options a container create may set: listed flags and sizes only, never mount flags such as
  bind."), used by both files.

## F12 — Reserve names through a callback

`allowWithAnonymousVolumes` returns a `BodyNeedingVolumeNames` with `volumeCount` and
`withNames(names)`, which throws when `names.length !== count` — a case the proxy can never
produce, because it reserves exactly `volumeCount` names. Replace both members with one:
`complete(reserveName: () => VolumeName): string`, which calls `reserveName` once per anonymous
volume, in Binds, Volumes, Mounts order, and returns the completed body text. The proxy passes a
callback that reserves through `objects.reserveAnonymousVolumeName()` and collects the reserved
names for `DaemonResponseContext.reservedVolumeNames`. Remove the throw.

## Steps

- [ ] **Step 1: Failing tests** (`container-create-policy.test.ts` unless noted):
  - "[container-create] a mount of a subpath of the agent's volume is allowed": `Mounts:
    [{Type:"volume", Source:"<agent volume>", Target:"/data", VolumeOptions:{Subpath:"cache"}}]` →
    allow; assert the forwarded path, query, and body (with `Subpath` unchanged).
  - "[container-create] a subpath of another volume is refused": same with a volume that is not
    the agent's → forbidden, `volume "<name>" does not belong to this agent`.
  - "[container-create] a tmpfs mount option that is not listed is refused": `HostConfig.Tmpfs:
    {"/scratch":"rw,bind"}` → forbidden, `tmpfs option "bind" is not allowed`; and
    `TmpfsOptions: {Options: [["rbind"]]}` → the same reason with `rbind`.
  - "[container-create] listed tmpfs options are forwarded": `{"/scratch":"rw,noexec,size=64m"}`
    and `Options: [["noexec"],["mode","1770"]]` → allow; assert the forwarded body.
  - "[container-create] a relative tmpfs target is refused".
  - `anonymous-volumes.test.ts`: replace the `withNames` count-mismatch test with "[container-create]
    each anonymous volume reserves one name, in Binds, Volumes, Mounts order" using a counting
    `reserveName`.
  Run `pnpm test`; the new tests fail.

- [ ] **Step 2: Implement** D6, O1, F12.

- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0.

- [ ] **Step 4: Commit** (three commits, one per item):
  ```bash
  git commit -m "feat: allow volume subpath mounts of the agent's own volumes" \
    -m "Docker resolves a subpath beneath the volume without following symlinks, so a subpath of an agent's own volume cannot reach host files."
  git commit -m "fix: accept only listed tmpfs options in container create" \
    -m "Tmpfs option strings were forwarded unchecked; only the known size, mode and flag options are needed."
  git commit -m "refactor: reserve anonymous volume names through a callback" \
    -m "Passing a list of names allowed a count mismatch the proxy can never produce; a callback removes that case."
  ```
