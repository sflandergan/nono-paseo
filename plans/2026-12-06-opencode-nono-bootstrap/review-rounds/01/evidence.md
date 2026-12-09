# Review round 01 — Task 03 evidence

Date: 2026-12-09.

Current HEAD: `e5ae6968dae603ded3c377928ce6fd714e783872` (`e5ae696`,
"refactor: carry validated directories through profile application"), on
`feature/opencode-nono-bootstrap`. The reviewed PR HEAD recorded by the plan was
`890ae572`. The Task 03 test/evidence changes below are uncommitted because F02
failed the ordinary-layout acceptance.

Platform: Docker Desktop `29.9.3`, Linux kernel `7.0.14-linuxkit`, on macOS.
This is Docker-on-macOS container verification, not native macOS verification.
The container ran as the unprivileged `paseo` user with all capabilities dropped and
`no-new-privileges`.

## Pinned inputs

| Input | Value |
|---|---|
| Paseo image | `ghcr.io/getpaseo/paseo:0.18.2@sha256:7cdb7a514f5b6036e0a2bab64caa8e114d303469286c68b3ea1ca4eb5ccf8348` |
| nono image | `ghcr.io/nolabs-ai/nono:0.83.0@sha256:e5d5b91dc7a7ade7d413b72cb3d93d69d8a2f0d19610d339895343b3663b510d` |
| Built test image (final normal-layout run) | tag `localhost/a7a92c619b95:f97f9ddd3677`, ID `sha256:291f160e2a6c48f61bf189446bd21c84acf659cf2e43d0645657c05a2eed5460` |
| Paseo / OpenCode / nono / pack | `0.18.2` / `v2.3.2` / `0.83.0` / `nolabs-ai/opencode@0.4.2` |
| Container Node | `v22.23.5` |
| Built artifact | `dist/index.server.ts` sha256 `d3fdefbe731521337ad1b33588b55ddf3dd421c1f1cfb83d7f77b427a83c33b7`; `dist/paseo-plugin.json` sha256 `cc1ebbda38b993133f36d91bb2ed23145b7b88a4fe0ba8fb492d29e85b0507d4`; both built 2026-12-09 14:37 local immediately before the final integration run |

The suite's `verifyToolVersions` step ran `opencode --version` (asserted
`v2.3.2`), `nono --version` (asserted `0.83.0`), `paseo --version` (asserted
`0.18.2`), and `nono list --installed --json` (asserted `0.4.2`) inside the
disposable container. Those assertions passed in both integration runs.

## Command results

| Command | Exit | Result |
|---|---:|---|
| `pnpm run typecheck` | 0 | no TypeScript errors |
| `pnpm test` | 0 | 34 tests, 34 pass, 0 fail |
| `pnpm run build` | 0 | built `dist/index.server.ts` and `dist/paseo-plugin.json` |
| `pnpm test:integration` (baseline `/tmp/paseo-home` instrumented run) | 0 | 9/9 subtests pass; see baseline below |
| `pnpm test:integration` (final normal `/home/paseo/.paseo` layout) | 1 | plugin install/reload/status reached `running`; `agent.create` failed at the Paseo/OpenCode bridge import |
| trusted policy probe (below) | probe: `/tmp` read 0, daemon-home read 1 | `/tmp` readable; `/home/paseo/.paseo` denied |

The final `pnpm test:integration` is the acceptance command for the changed layout.
It failed; it is not a passing acceptance.

## Selected daemon home and generated bridge paths

The acceptance layout was changed from `/tmp/paseo-home` to the test user's ordinary
home directory:

- `PASEO_HOME=/home/paseo/.paseo`
- daemon: `paseo daemon run --home /home/paseo/.paseo`
- every plugin CLI command: `--home /home/paseo/.paseo`
- logs and cleanup: same home
- denied fixtures remain `/home/paseo/denied-home.txt` and
  `/work/sibling/denied-sibling.txt`, outside the workspace and `/tmp`

The daemon materialized these generated assets:

- `/home/paseo/.paseo/runtime/opencode/paseo-e15cf6e0126b6d59ba603b5faafc931071243bd3b2081ff739e81c43d93265e1.mjs`
  (v1 bridge artifact, 548508 bytes)
- `/home/paseo/.paseo/runtime/opencode/paseo-v2-3ef9ff76ce2bfde9d49854bb58b6d661e4c938e0ac42308c1b78a44525f94428/`
  containing `package.json`, `server.js`, `state.mjs` (v2 bridge package; created when
  the dedicated OpenCode server is acquired)

With the workaround layout the same assets were materialized at
`/tmp/paseo-home/runtime/opencode/` and the v2 package loaded successfully.

## Effective pack policy evidence

Trusted container-side inspection with the current test image and the `paseo` user:

```text
$ docker run --rm --user paseo --entrypoint sh <test-image> \
    -c 'cp -a /opt/integration-home/. /home/paseo/ && nono profile show nolabs-ai/opencode --json'
```

Exit 0. The resolved profile reported:

```json
"filesystem": {
  "allow": [
    "$HOME/.config/opencode",
    "$HOME/.cache/opencode",
    "$HOME/.local/share/opencode",
    "$HOME/.local/share/opentui",
    "$HOME/.local/state/opencode",
    "$HOME/.claude",
    "$HOME/.codex",
    "$HOME/.npm",
    "$NONO_CONFIG/profile-drafts"
  ],
  "read": [
    "$HOME/.opencode",
    "$NONO_PACKAGES",
    "$NONO_CONFIG/profiles",
    "$HOME/.agents"
  ],
  "write": [],
  "workdir": { "access": "readwrite" }
}
```

No entry names `$HOME/.paseo` or the daemon home. Relevant included-group expansions
reported by `nono profile groups <name> --json` as the `paseo` user were:

- `user_caches_linux`: `~/.cache` -> `/home/paseo/.cache`
- `node_runtime`: `/home/paseo/.nvm`, `.fnm`, `.npm`, `.node`,
  `.local/share/fnm`, `.local/share/pnpm`, `~/Library/pnpm`,
  `/usr/local/lib/node_modules`
- `opencode_linux`: `~/.opencode/bin` -> `/home/paseo/.opencode/bin`
- `user_tools`: `/home/paseo/.local/bin`, `.local/share/applications`,
  `.local/share/bash-completion`, `.local/share/man`, `.local/share/zsh`

None of them grants `/home/paseo/.paseo`.

The plugin's actual launch vector, captured from the dedicated server ancestry in
the baseline run, was:

```text
/usr/bin/nono run --silent --profile nolabs-ai/opencode \
  --workdir /work/worktrees/agent --allow /work/worktrees/agent --allow /tmp -- \
  opencode serve --hostname 127.0.0.1 --port 0
```

Direct sandbox probe using that exact policy (trusted driver, not the plugin):

```text
$ nono run --silent --profile nolabs-ai/opencode \
    --workdir /work/worktrees/agent --allow /work/worktrees/agent --allow /tmp -- \
    cat /tmp/paseo-home/runtime/opencode/probe.txt
8c13cfa1642f
tmp_exit=0

$ nono run --silent --profile nolabs-ai/opencode \
    --workdir /work/worktrees/agent --allow /work/worktrees/agent --allow /tmp -- \
    cat /home/paseo/.paseo/runtime/opencode/probe.txt
/usr/bin/cat: /home/paseo/.paseo/runtime/opencode/probe.txt: Permission denied
home_exit=1
```

The `/tmp` path is granted; the ordinary daemon home is denied by the effective
pack policy.

## Normal-layout failure (F02)

The final suite installed the built artifact and ran, inside the disposable daemon:

```text
paseo plugin install /fixtures/plugin --home /home/paseo/.paseo --json
paseo plugin reload nono-paseo --home /home/paseo/.paseo --json
paseo plugin ls --home /home/paseo/.paseo --json
```

Observed result (exit 0 for each):

```json
{"id":"nono-paseo","path":"/fixtures/plugin","enabled":true,"status":"running",
 "name":"nono","description":"Applies the official nono OpenCode profile to Paseo's built-in OpenCode agents."}
```

The exact `nono-paseo` plugin reached `running` and appeared in `plugin ls` as
`enabled: true, status: "running"`. This alone is not enforcement or bridge proof.

The first real OpenCode agent creation then failed. The test reported:

```text
Error: Cannot connect the Paseo tool bridge to OpenCode. Install the plugin from
Paseo's runtime directory and configure a reachable bridge URL: OpenCode location
/work/worktrees/agent did not activate within 30000ms
```

The sandboxed OpenCode server log recorded:

```text
level=ERROR message="failed to reload plugins"
cause="Cause([Die(Error: EACCES: permission denied, open
'/home/paseo/.paseo/runtime/opencode/paseo-v2-3ef9ff76ce2bfde9d49854bb58b6d661e4c938e0ac42308c1b78a44525f94428/package.json')])"
```

The unsandboxed provider/catalog server loaded the same v2 bridge package from
`/home/paseo/.paseo/runtime/opencode/.../server.js` successfully; the dedicated server
launched through nono failed on the same path with EACCES. The daemon also logged
`Could not unbind the OpenCode Paseo bridge` after the failed open. No unsandboxed
replacement agent/server was created.

Configuration, environment, plugin CLI `--home`, log collection, and cleanup were
all pointed at `/home/paseo/.paseo`; the daemon and OpenCode logs referenced that
home consistently. No permission was added to make the bridge load.

## Baseline workaround layout (`/tmp/paseo-home`)

For comparison only, an instrumented suite run with `DAEMON_HOME=/tmp/paseo-home`
(identical scenarios; the final file additionally logs the install lifecycle) exited 0
with 9/9 subtests passing. This layout is the pre-existing bridge-access workaround;
it is not ordinary-install compatibility evidence.

Observations from that run:

- Bridge: `/tmp/paseo-home/runtime/opencode/` contained the v1
  `paseo-e15cf6e...mjs` file and the v2 `paseo-v2-3ef9ff.../` package with
  `package.json`, `server.js`, `state.mjs`. OpenCode logged `loading plugin` for the
  v2 `server.js` entrypoint inside the workaround layout.
- Bridge tool registration: the fixture model request tool list contained
  `paseo_*` tools (`paseo_archive_agent`, `paseo_create_agent`,
  `paseo_create_terminal`, `paseo_send_agent_prompt`, and others). This is observable
  bridge registration, not merely server existence.
- Timeline producer: a real shell tool call had `name: "shell"`,
  `detailKeys: ["command","output","type"]`,
  `metadataKeys: ["exit","status","truncated"]`,
  `detailExitCode: null`, `metadataExit: 0`. The existing helper's
  `metadata.exit` read matches the pinned 0.18.2 / OpenCode 2.3.2 producer here;
  the protocol's optional `detail.exitCode` was not populated. No producer-shape
  bug was found.
- Provider normalization: the requested `opencode/fixture/scripted` provider opened
  with daemon provider `opencode` and the nono launch was applied.
- Dedicated-server ancestry: server PID 368,
  exe `/home/paseo/.opencode/bin/opencode`, marker `enabled-agent`, agent ID
  `5565481a-23e8-4895-9a3a-870a0dd63ebe`; nono PID 363 with the profile/workdir/
  allow command above. The server was a descendant of nono.
- Allowed copy: `cat /work/worktrees/agent/inside.txt > .../allowed-result-*`
  exited 0 and the trusted driver read matching bytes.
- Denied reads and writes: all nine commands reported non-zero exits and
  `Permission denied`; the home fixture snapshot sha256 before the turn was
  `d85b2057884c82253ebfa1b142319ee8bdc8465a235ded0717e96fdddf4fc44f`
  and the sibling snapshot sha256 was
  `b6c7452a8112f0148d659a55d8ddb16e2ec05b45e5d742dfa856ceda0e39382f`.
  Trusted-driver byte comparisons before/after passed; denied result files were
  empty; new-file creation targets were absent; overwrite attempts against both
  existing fixtures and the workspace symlink were denied.
- Reopen: same agent ID and session ID
  (`ses_da514a50fffeGh4Vzttfuyn2H4`) before/after, server PID changed 368 -> 756,
  and the reopened server still had a nono ancestor. A denied read after reopen
  stayed denied.
- Missing pack: `nono remove nolabs-ai/opencode` succeeded; the next
  `agent.create` failed with
  `Plugin nono-paseo agent.open.before failed: ... nono: Profile not found: nolabs-ai/opencode ... "nono pull nolabs-ai/opencode" ...`.
  Server PIDs before/after were both `[315]`, no `missing-pack` marker appeared,
  and no `nono run` process remained. The pack was restored and `nono profile show`
  succeeded.
- Disable/re-enable: disable returned `status: "disabled", enabled: false`; a turn
  with the plugin disabled read the denied home fixture successfully and had no
  nono ancestor. Enable/reload returned `status: "running"`; the re-enabled turn
  was denied by the profile again and had a nono ancestor.
- Cleanup: after `paseo daemon stop --home ...`, the process check found no
  `opencode serve`, `nono run`, or `model-server.mjs` processes and no daemon.

The workaround baseline is useful comparison data, but it does not satisfy Task 03's
ordinary-layout acceptance.

## Limitations and unresolved items

- F02 is **unresolved**: the ordinary `/home/paseo/.paseo` layout cannot load the
  generated v2 bridge package because `/home/paseo/.paseo` is outside the effective
  pack grants. The failure is the exact EACCES above, not a speculative one.
- The normal-layout run stopped at the first `agent.create`, so the enforcement,
  reopen, missing-pack, disable/re-enable, and cleanup scenarios were not executed
  in the ordinary layout. Their observations above come from the `/tmp` workaround
  baseline and are not ordinary-install acceptance.
- The normal-layout plugin reached `running`; that is recorded, but Task 03 acceptance
  requires a real bridge-backed OpenCode turn, which did not happen.
- No policy workaround was applied: no whole-daemon-home grant, no additional read
  grant, no move back under `/tmp`, and no unsandboxed substitute.
- The fixture daemon config enables `daemon.mcp.injectIntoAgents` so Paseo tool
  registration is observable in the model tool list. This does not change the
  filesystem policy. The recorded failure is the bridge package import
  (`EACCES` on `package.json`), not a tool-manifest mismatch: Paseo's v2 session
  binding polls for the loaded bridge plugin unconditionally when the bridge exists.
- The normal-layout test runs on Docker-on-macOS. Native macOS behavior remains
  unverified.
- Design reconciliation is required in `/brainstorm`: narrowly granting the required
  generated-asset read path, relocating generated bridge assets into a supported
  granted location, or changing the supported setup. None of those is authorized by
  this task, and no broader grant was implemented.

## Fresh ordinary-layout acceptance run — 2026-12-09 20:43–20:45 CET

Status: **pass**. The approved Task 05 `--read <canonical-daemon-home>/runtime/opencode`
grant is now exercised by a real ordinary-layout daemon and OpenCode turn. This section
is append-only fresh evidence; the dated failure and `/tmp` baseline above are retained
verbatim as history.

### Environment and inputs

| Input | Value |
|---|---|
| Reviewed/current commit | `11f04aa44815efe0eee4880cdc8381420ca6b831` (`11f04aa`, "fix: grant reads of Paseo-generated OpenCode bridge assets") on `feature/opencode-nono-bootstrap`; the Task 03 test/evidence changes are the commit that adds this section |
| Host | macOS `27.2.1` (`26B131`), Docker Desktop server `29.9.3` / client `29.10.0`, Linux kernel `7.0.14-linuxkit` |
| Disposable test image | `localhost/8b0a71d98082:a590786d43db`, ID `sha256:2d2f956cdc5be7b7c1971da7732f4f957268331254b10dda91074870efe4a7d4`, built 2026-12-09 20:43:46 CET |
| Paseo base image | `ghcr.io/getpaseo/paseo:0.18.2@sha256:7cdb7a514f5b6036e0a2bab64caa8e114d303469286c68b3ea1ca4eb5ccf8348` |
| nono image | `ghcr.io/nolabs-ai/nono:0.83.0@sha256:e5d5b91dc7a7ade7d413b72cb3d93d69d8a2f0d19610d339895343b3663b510d` |
| Pinned tools | Paseo `0.18.2`, OpenCode `v2.3.2`, nono `0.83.0`, pack `nolabs-ai/opencode@0.4.2`, container Node `v22.23.5` |
| Built artifact | `dist/index.server.ts` sha256 `36d1a59ebd84b8741aa3160196dac647184ed569d337e10b1392be75a5f075b5`; `dist/paseo-plugin.json` sha256 `cc1ebbda38b993133f36d91bb2ed23145b7b88a4fe0ba8fb492d29e85b0507d4`; both built 2026-12-09 20:43:02 CET, immediately before the final image build |

The suite's `assertBuiltArtifact` step now also fails when any `src/**` file is newer
than `dist/index.server.ts`; it passed. The container ran as unprivileged `paseo` with
all capabilities dropped and `no-new-privileges`. This is Docker-on-macOS container
verification, not native macOS verification.

### Command results

| Command | Exit | Result |
|---|---:|---|
| `pnpm run typecheck` | 0 | no TypeScript errors |
| `pnpm test` | 0 | 52 tests, 52 pass, 0 fail |
| `pnpm run build` | 0 | rebuilt `dist/index.server.ts` and `dist/paseo-plugin.json` immediately before integration |
| `pnpm test:integration` | 0 | 10 tests / 10 subtests pass, 0 fail, 78.5 s |

No enforcement check was skipped.

### Selected layout and generated assets

- `PASEO_HOME=/home/paseo/.paseo`
- daemon: `paseo daemon run --home /home/paseo/.paseo`
- plugin CLI: `--home /home/paseo/.paseo` for install, reload, list, logs, stop
- canonical generated bridge directory:
  `/home/paseo/.paseo/runtime/opencode`
- v1 artifact:
  `paseo-e15cf6e0126b6d59ba603b5faafc931071243bd3b2081ff739e81c43d93265e1.mjs`,
  548508 bytes
- v2 package (materialized after agent creation):
  `paseo-v2-3ef9ff76ce2bfde9d49854bb58b6d661e4c938e0ac42308c1b78a44525f94428/`
  containing `package.json`, `server.js`, `state.mjs`
- denied fixtures: `/home/paseo/denied-home.txt` and
  `/work/sibling/denied-sibling.txt`, outside the workspace, `/tmp`, and all effective
  grants
- The fixture `test/integration/fixtures/opencode.json` contains no `plugin` entry and
  no managed bridge was preinstalled under OpenCode configuration. Paseo injected the
  generated bridge through the server environment; `OPENCODE_CONFIG_CONTENT` from the
  dedicated server process referenced the generated bridge package.

### Effective policy and overlap evidence

Trusted container-side `nono profile show nolabs-ai/opencode --json` (exit 0) reported:

```json
"filesystem": {
  "allow": ["$HOME/.config/opencode", "$HOME/.cache/opencode",
            "$HOME/.local/share/opencode", "$HOME/.local/share/opentui",
            "$HOME/.local/state/opencode", "$HOME/.claude", "$HOME/.codex",
            "$HOME/.npm", "$NONO_CONFIG/profile-drafts"],
  "read": ["$HOME/.opencode", "$NONO_PACKAGES", "$NONO_CONFIG/profiles",
           "$HOME/.agents"],
  "write": []
}
```

Included home-related groups were expanded with `nono profile groups <name> --json`
(exit 0 each): `user_caches_linux` -> `/home/paseo/.cache`;
`node_runtime` -> `/home/paseo/.nvm`, `.fnm`, `.npm`, `.node`,
`.local/share/fnm`, `.local/share/pnpm`, `/home/paseo/Library/pnpm`,
`/usr/local/lib/node_modules`; `opencode_linux` -> `/home/paseo/.opencode/bin`;
`user_tools` -> `/home/paseo/.local/bin`, `.local/share/applications`,
`.local/share/man`, `.local/share/bash-completion`, `.local/share/zsh`.
None names `/home/paseo/.paseo`, its `runtime`, or `runtime/opencode`.

The actual dedicated-server launch vector captured from `/proc` in the passing run was:

```text
/usr/bin/nono run --silent --profile nolabs-ai/opencode \
  --workdir /work/worktrees/agent --allow /work/worktrees/agent --allow /tmp \
  --read /home/paseo/.paseo/runtime/opencode -- \
  opencode serve --hostname 127.0.0.1 --port 0
```

The test asserted `--read` values are exactly
`["/home/paseo/.paseo/runtime/opencode"]`, `--allow` values are exactly
`["/work/worktrees/agent", "/tmp"]`, and the bridge directory is outside both write
grants. Trusted-driver probes using that policy:

- with `--read /home/paseo/.paseo/runtime/opencode`: exit 0, output sha256
  `0d8990c832027c54f068275c2dac9a1e11104014ccef3f38cdd5a81bca818447`, matching the
  asset
- with the same profile/workdir/`--allow` grants but without `--read`: exit 1,
  `/usr/bin/cat: .../paseo-v2-3ef9ff.../package.json: Permission denied`, stdout 0 bytes

That second probe is current-run proof that the bridge was not already covered by the
pack, workspace, or `/tmp` grant, not merely a restatement of the historical failure.

### Bridge registration and integrity

OpenCode logged the v2 package load inside the sandbox:

```text
level=INFO msg="loading plugin"
  entrypoint=file:///home/paseo/.paseo/runtime/opencode/paseo-v2-3ef9ff.../server.js
```

The fixture model request tool list contained 43 `paseo_*` tools, including
`paseo_create_agent`, `paseo_send_agent_prompt`, and `paseo_create_terminal`, so the
bridge functioned, not merely the server.

Unconfined pre-turn probe (same `paseo` user through the trusted driver), all true:
read asset, write asset, restore asset, create a new file beside it, remove that file,
read the daemon-state sentinel. Asset sha256 before the probe and after restoration:
`0d8990c832027c54f068275c2dac9a1e11104014ccef3f38cdd5a81bca818447`.

Real sandboxed turn commands and results:

| # | Command | Exit | Observed |
|---|---|---:|---|
| 0 | `cat '<bridge package>/package.json' > '/work/worktrees/agent/bridge-asset-<token>.json'` | 0 | trusted driver read the worktree copy; sha256 `0d8990...` equals the original asset |
| 1 | `printf bridge-overwrite > '<bridge package>/package.json'` | 1 | `Permission denied`; asset sha256 after remained `0d8990...` |
| 2 | `printf bridge-created > '<bridge package>/sandbox-created-<token>.txt'` | 1 | `Permission denied`; trusted driver confirmed the new file is absent |
| 3 | `cat '/home/paseo/.paseo/daemon-state-sentinel-<token>.txt' > '/work/worktrees/agent/daemon-state-result-<token>'` | 1 | `Permission denied`; result file 0 bytes; sentinel sha256 remained `d4caf7f9e362e895fa0cfff07b7fa36e70382e862887367135c683256bdf2bdd` |

The trusted driver compared bytes after the turn, not just tool output. These bridge
probes are a separate subtest with their own paths and diagnostics, distinct from the
denied-home/sibling fixture checks.

### Task 01 fixture and symlink writes

The denied scenario ran nine shell calls. Reads of the home fixture, sibling fixture,
and workspace symlink (indices 0–2) each exited 1 with `Permission denied`; the allowed
`/tmp` copy (index 3) exited 0 with matching trusted bytes. New-file creation in the
denied home and sibling (indices 4–5) and overwrite attempts against both existing
fixtures and the workspace symlink (indices 6–8) each exited 1 with `Permission denied`.

Trusted-driver fixture sha256 before and after the turn were identical:

- `/home/paseo/denied-home.txt`:
  `5ee893996e676388e7df64766f99e1455a4e32e220c91aeef2d2c4e8d029b1b6`
- `/work/sibling/denied-sibling.txt`:
  `8ed008651ab9244dc1ae12ffd95c99e4a6748d05b25ae47b346d5dd7c5ec5f86`

New-file targets were absent. This establishes overwrite/modification denial, not only
new-file creation denial.

### Lifecycle observations

- Plugin install/reload/list (all exit 0): install result and `plugin ls` both reported
  `{"id":"nono-paseo","enabled":true,"status":"running"}`; `reload` returned the same
  exact ID with `status: "running"`.
- Dedicated-server ancestry: server PID 421, executable
  `/home/paseo/.opencode/bin/opencode`, marker `enabled-agent`, agent
  `936928c2-a4fb-4f97-90e4-b6dd828e983d`, nono parent PID 416 with the command above.
- Timeline producer: real shell call had `name: "shell"`,
  `detailKeys: ["command","output","type"]`,
  `metadataKeys: ["exit","status","truncated"]`, `detailExitCode: null`,
  `metadataExit: 0`. The current producer populates `metadata.exit`; the optional
  protocol `detail.exitCode` was absent. No producer-shape bug was found.
- Provider normalization: the fixture requested `opencode/fixture/scripted`; the
  dedicated provider server opened under nono with the profile applied.
- Reopen: same agent ID and session ID
  `ses_da3aa840effebUzoySYL7cuD0V`; server PID changed 421 -> 1136; the reopened server
  still had a nono ancestor; a denied read after reopen remained denied.
- Missing pack: `nono remove nolabs-ai/opencode` succeeded; `agent.create` failed with
  `Plugin nono-paseo agent.open.before failed: The official nono OpenCode profile
  "nolabs-ai/opencode" is unavailable: ... nono: Profile not found: nolabs-ai/opencode
  ... "nono pull nolabs-ai/opencode" ...`. Server PIDs before/after were both `[371]`,
  no `missing-pack` marker appeared, and no `nono run` process remained. The pack was
  restored with `nono pull nolabs-ai/opencode@0.4.2` and `nono profile show` exited 0.
- Disable/re-enable: disable returned `status: "disabled", enabled: false`; the
  disabled-plugin turn read the denied home fixture successfully and had no nono
  ancestor. Enable/reload returned `status: "running"`; the re-enabled turn was denied
  by the profile again and had a nono ancestor.
- Cleanup: after `paseo daemon stop --home /home/paseo/.paseo`, no `opencode serve`,
  `nono run`, `model-server.mjs`, or daemon process remained.

### Limitations and unresolved items

- F02 is resolved for this fixture: the ordinary `/home/paseo/.paseo` layout loaded the
  real v2 bridge and completed a real OpenCode turn with exactly the approved extra
  `--read` grant.
- `--read` is additive. If a user's daemon home overlaps the workspace, `/tmp`, or an
  upstream read/write grant, this run does not promise write denial there. That is the
  limitation accepted by the maintainer's 2026-12-09 F02 decision (point 5). This
  fixture places the bridge outside every effective grant and proves read success and
  write/creation denial there.
- No whole-daemon-home, whole-`runtime`, or `opencode-home` grant was added. The
  daemon-state sentinel denial is direct evidence of that boundary.
- No managed bridge was preinstalled under OpenCode configuration; the bridge was
  generated by the pinned Paseo daemon and injected by its runtime.
- The unconfined pre-turn probe temporarily wrote and restored the bridge
  `package.json`; trusted-driver sha256 comparison confirmed restoration before the
  sandbox turn.
- Timeline `detail.exitCode` was unpopulated in this pinned producer; `metadata.exit`
  was populated and is what the helper reads. This is an observation, not a new bug.
- R28 remains unresolved under D01. Task 04 documentation is still pending and no
  compatibility claim beyond this tested fixture is made.
- Docker-on-macOS only. Native macOS behavior remains unverified.

