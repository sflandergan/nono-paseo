# OpenCode Playwright profile on macOS

Issue: [#48](https://github.com/sflandergan/nono-paseo/issues/48)
Decision: [ADR 0009](../../docs/adr/0009-opencode-playwright-profile-on-macos.md)

## Goal

On macOS, a sandboxed OpenCode agent can launch the Chromium browsers Playwright installs, so
browser tests run in agent sessions.

Today every launch dies with `bootstrap_check_in
org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)`: Chromium registers
a Mach service at start, and nono's Seatbelt policy allows looking services up but not registering
them.

## Non-goals

- Google Chrome, Edge, Brave, Electron, Playwright's WebKit, and Playwright's Firefox (untested).
- GPU or IOKit access.
- Running Chromium's own sandbox inside nono's.
- Selecting profiles per project or in a UI (#5).
- Any change to Linux launches, including WSL2.
- The Docker workspace volume error mentioned in the notes of #48; it is unrelated and needs its own
  issue.

## Evidence

Measured on Apple Silicon with nono 0.84.0, pack `nolabs-ai/opencode` 0.4.2, and Playwright's
Chromium build 1259, all headless:

| Case | Official profile | With the Mach rule |
|---|---|---|
| Playwright, headless shell | fails at launch | launch, page, and screenshot work |
| Playwright, Chrome for Testing | fails at launch | launch and page work; screenshot fails |
| The same with `--disable-gpu` | not run | launch, page, and screenshot work |
| Headless shell without `--no-sandbox` | not run | exits: Chromium's sandbox cannot nest |

- Chrome for Testing registers `com.google.chrome.for.testing.MachPortRendezvousServer.<pid>`, not
  the name in #48.
- `nono profile show --json` differs between the two profiles only in name, description, parent, and
  the added rule.
- `nono why` and `nono profile show --format manifest` accept a profile file path.
- In one earlier run, the Chrome for Testing case stalled instead of failing its screenshot.
- Headed launches have not been tested.

## Behaviour

### The profile

The OpenCode Playwright profile is named `opencode-playwright`. It extends `nolabs-ai/opencode` and
adds exactly one entry to `unsafe_macos_seatbelt_rules`:

```text
(allow mach-register (global-name-regex #"^(org\.chromium\.Chromium|com\.google\.chrome\.for\.testing)\.MachPortRendezvousServer\.[0-9]+$"))
```

Its description says that it is the official OpenCode profile plus permission to launch Playwright's
Chromium browsers on macOS, and that WebKit is not covered.

### Selection

- **macOS** (`process.platform === "darwin"`): every opening of a supported provider uses the
  OpenCode Playwright profile. There is no setting.
- **Every other platform:** the official OpenCode profile is used. The OpenCode Playwright profile
  is neither written nor passed to nono, and the launch arguments are unchanged.

`prepareOpenCodeProfile` is the only place that makes this choice. On every platform it first checks
the official pack and pulls it when missing, because both profiles need it. On macOS it then writes
the profile file, because nono reads the profile from disk.

### The profile file

- Path: `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`; directory mode `0700`, file
  mode `0600`.
- It is rewritten on every macOS opening, which repairs a stale or edited copy.
- It is written to a uniquely named temporary file in the same directory and renamed, so concurrent
  openings never expose a partial file. A failed write removes its temporary file.
- It is shared by all agents and is not removed on archive.
- The launch adds no grant for it. nono reads it before the sandbox starts.

### Errors

| Failure | Result |
|---|---|
| The profile file cannot be written or resolved | One warning naming the path and cause; the launch uses the official OpenCode profile, so it stays sandboxed but browsers do not start |
| `PASEO_HOME` is missing or invalid | The opening is refused, as today |
| The official pack is missing | Pulled once, as today |
| nono is missing, or the pack check or pull fails | The opening is refused on every platform; this never falls back |
| nono rejects the OpenCode Playwright profile | The launch fails with nono's error; it is never retried unsandboxed |

## Architecture

All paths are below `src/runtime-security/`. No package or dependency is added.

### New modules

| Module | Main exports | Responsibility |
|---|---|---|
| `profile-application/opencode-profile.ts` | `OPENCODE_PACK` (moved from `nono.ts`), type `OpenCodeProfile` | What a launch can apply: the official pack's name or the `FilePath` of the OpenCode Playwright profile |
| `profile-application/opencode-playwright-profile.ts` | `OPENCODE_PLAYWRIGHT_PROFILE` | The profile content; no I/O |
| `profile-application/opencode-playwright-profile-file.ts` | `writeOpenCodePlaywrightProfile(paseoHome): Promise<FilePath>` | Writes the file and returns its validated path |
| `profile-application/prepare-opencode-profile.ts` | `prepareOpenCodeProfile(...): Promise<OpenCodeProfile>` | Ensures the official pack and makes the platform choice; on macOS, writes the profile file or falls back with a warning |
| `profile-application/opencode-pack.ts` | `ensureOpenCodePack(...)` | Checks the official pack and pulls it once when missing; moved from `nono.ts` |
| `profile-application/nono-executable.ts` | `findNonoExecutable()` | Finds nono on the daemon `PATH`; moved from `nono.ts` |
| `atomic-file.ts` | `writeFileAtomically(...)` | Temporary file and rename, extracted from `docker-access/agent-docker-objects-file.ts` |

### Changed modules

| Module | Change |
|---|---|
| `profile-application/apply-profile.ts` | Finds nono once, calls `prepareOpenCodeProfile`, and passes both results on; `ApplyProfileOptions` gains `logger`, and `platform` for tests |
| `profile-application/nono.ts` | Only assembles launch arguments; `BuildNonoLaunchCommandInput` gains `nonoExecutable` and `profile` |
| `profile-application/nono-directory-access.ts` | Reads denied paths from the profile named by the launch's `--profile` argument; rejects when there is none |
| `profile-application/file-path.ts` | `FileRole` gains `"OpenCode Playwright profile"` |
| `absolute-path.ts` | Gains `joinAbsolutePath`, which names a path below an absolute one |
| `docker-access/docker-access-logger.ts` | Becomes the shared `plugin-logger.ts` with `PluginLogger`; a mechanical rename in its importers |
| `docker-access/agent-docker-objects-file.ts` | Uses `writeFileAtomically`; a failed save now removes its temporary file, and nothing else changes |
| `../index.server.ts` | Passes the logger to `applyProfile` |

### Data flow

```text
index.server.ts
├─ applyProfile
│  ├─ findNonoExecutable
│  ├─ prepareOpenCodeProfile
│  │  ├─ ensureOpenCodePack               (check, or pull when missing)
│  │  └─ writeOpenCodePlaywrightProfile   (macOS only)
│  │     └─ writeFileAtomically
│  └─ buildNonoLaunchCommand({ nonoExecutable, profile, ... })
│     └─ nono run --silent --profile <profile> ...
└─ prepareMounts
   └─ readNonoDirectoryAccess             (denied paths of the launch's own profile)
```

## Security

- Sandboxed processes may register only the two test-browser service names. Names of the user's
  everyday Google Chrome stay blocked.
- Accepted: an agent can claim one of the allowed names and disrupt a Playwright browser the user
  runs outside the sandbox.
- The profile file decides the sandbox of later launches, so it lives outside agents' normal write
  access. A workspace that contains the Paseo home is the exception; rewriting on every opening
  narrows but does not close that case.

## Testing

Unit tests:

- the profile extends the official pack and contains exactly the one rule;
- the rule's pattern matches both browsers' names, and not `com.google.Chrome`, a missing or
  non-numeric process ID, or a name with extra text around it;
- macOS launches name the profile file, and other platforms use the official pack with unchanged
  arguments and write no file;
- a failed write warns once and falls back to the official profile;
- a failed pull of the official pack refuses a macOS opening instead of falling back;
- an edited file is replaced, and concurrent writes leave a complete file and no temporary files;
- a path denied only by the launch's own profile refuses Docker workspace mounts, and so does a
  launch without a profile;
- the existing tests for the agent Docker objects file still pass.

The Docker integration suite runs on Linux. It asserts that launches still use
`nolabs-ai/opencode`; it cannot show that Chromium starts on macOS.

Manual acceptance on a Mac, recorded in the PR, using a real sandboxed OpenCode agent:

1. A Playwright test with default settings passes headless, including a screenshot.
2. A headed Playwright test with `--disable-gpu` passes. If it fails, record the cause and return to
   the user before widening the profile.
3. An agent with Docker access can still use a Docker workspace mount.

## Documentation

With the implementation, update `docs/ARCHITECTURE.md`, `docs/features/profile-application.md`, and
`docs/features/index.md`. The feature map states the two project-side requirements: Chromium runs
with `--no-sandbox`, which Playwright passes by default, and the full Chrome for Testing build needs
`--disable-gpu`.

## Rollout

- Agents pick up the profile when they are next opened; running agents are unaffected.
- Nothing is migrated. After a revert, the leftover profile file is unused and harmless.
- Constraint on #5: profile selection may offer the OpenCode Playwright profile only on macOS.

## UI Design

ui-design: not-required

## Open questions

None.
