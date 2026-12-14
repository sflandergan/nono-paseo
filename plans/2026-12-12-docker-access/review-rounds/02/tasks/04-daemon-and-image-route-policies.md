# 04 — Daemon and image route policies

**Objective:** Ping, version, info, events and every image route have a Docker route policy with a reviewed parameter list, and `/build` refuses every parameter that is not reviewed.

**Branch:** `feature/14-docker-access`.

**Findings:** F2, F5, F8, F9; feedback T4906479980, T4906481716, T4906487213.

**Dependencies:** task 03. **Required context:** `plan.md` "Design".

**Files (new):**
- `src/runtime-security/docker-access/request-policy/route-policies/daemon-route-policies.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`
- `test/runtime-security/docker-access/request-policy/daemon-route-policies.test.ts`
- `test/runtime-security/docker-access/request-policy/image-route-policies.test.ts`

**Files (modify):** `request-policy/docker-route-policies.ts` (add both arrays).

**Read first (rule content to port; deleted in task 08):** `policy/daemon-info.ts`,
`policy/images.ts`, `docker-response-handling.ts` (`cappedVersionBody`, `responseHeaders` ping
case), `test/.../policy-daemon-info.test.ts`, `policy-images.test.ts`, `docker-cli-requests.test.ts`.

## Route policies

Daemon (`daemon-route-policies.ts`; header: "Route policies for the daemon's own endpoints and its
event stream"):

| Route name | Methods | Path | Query parameters | Body | Extra |
|---|---|---|---|---|---|
| `ping` | GET, HEAD | `/_ping` | none | none | `daemonResponse.headers`: copy headers and set `api-version` to the older of the daemon's and the reviewed API version, and `builder-version` to `1` |
| `version` | GET | `/version` | none | none | `daemonResponse.body`: when the body is an object, set `ApiVersion` to the same capped version |
| `info` | GET | `/info` | none | none | — |
| `events` | GET | `/events` | `since`, `until` (`unrestricted`), `filters` (field policy below) | none | `decide` adds the owner-label filter |

`events` details: the `filters` field policy's `review` accepts an empty value or a JSON object text
(strict JSON); it denies malformed (`events filters must be a JSON object`) and denies a `label`
that is not a list of strings or a map (`events label filter must be a list or a map of labels`).
`decide` returns an Allow whose query has `filters` set to the client's filters plus
`label: { …clientLabels as a map of label → true, "nono-paseo.agent=<agentId>": true }`, **also when
the client sent no `filters`**. Write the helper as a pure function with a name that says what it
does (`eventFiltersLimitedToAgent`) and document that Docker's `filters` is the event filter map.
No `decideDaemonInfo`; the daemon-info routes simply have no `decide`.

Images (`image-route-policies.ts`; header: "Route policies for registry, image and build
endpoints"):

| Route name | Methods | Path | Query parameters | Body |
|---|---|---|---|---|
| `registry-login` | POST | `/auth` | none | json: `username`, `password`, `auth`, `email`, `serveraddress`, `identitytoken`, `registrytoken` (all `text`) |
| `image-pull` | POST | `/images/create` | `fromImage`, `tag`, `platform` (`unrestricted`) | none; `decide` denies forbidden `image pull requires a fromImage parameter` when `fromImage` is absent or empty |
| `image-list` | GET | `/images/json` | `all`, `filters`, `shared-size`, `digests` | none |
| `image-inspect` | GET | `/images/{image...}/json` | none | none |
| `image-history` | GET | `/images/{image...}/history` | `platform` | none |
| `image-distribution` | GET | `/distribution/{image...}/json` | none | none |
| `image-tag` | POST | `/images/{image...}/tag` | `repo`, `tag` | none |
| `image-remove` | DELETE | `/images/{image...}` | `force`, `noprune`, `platforms` | none |
| `image-load` | POST | `/images/load` | `quiet`, `platform` | stream |
| `image-save` | GET | `/images/get` | `names`, `platform` | none |
| `image-build` | POST | `/build` | the reviewed list below | stream |

`image-build` reviewed parameters (legacy builder): `dockerfile`, `t`, `extrahosts`, `q`, `nocache`,
`cachefrom`, `pull`, `rm`, `forcerm`, `memory`, `memswap`, `cpushares`, `cpusetcpus`, `cpuperiod`,
`cpuquota`, `buildargs`, `shmsize`, `squash`, `labels`, `platform`, `target` (all `unrestricted`) and
`networkmode`. **Not listed, so denied:** `remote`, `outputs`, `version`, `session`, and every other
parameter. `networkmode` is a field policy: an empty value, `default`, `bridge` or `none` is
allowed; `host` is denied (`builds with networkmode=host are not allowed`); a `container:` mode is
denied (`builds with networkmode=<value> are not allowed`); any other value is a network reference
that must be the agent's network (`network "<v>" does not belong to this agent`, forbidden) and is
forwarded by its full ID; an unknown network is not found (`no such network: <v>`).

**Parameter lists need a check, not a guess.** The lists above come from the Docker Engine API
reference as remembered. Before finishing, read the Docker CLI 29 request bodies and queries in
`docker-cli-requests.test.ts` and the integration scenario `test/integration/scenarios/docker-access.ts`.
If a real client sends a parameter that is not listed for a route it uses, add it (and a test), and
list the addition in the task report. If the CLI sends an empty `remote=`, add `remote: mustBeEmpty`
to `image-build` and keep a test that a non-empty `remote` is denied. Do not add parameters on a
guess.

## Steps

- [x] **Step 1: Failing tests first.** Titles start with the route name in brackets. Every allow
  case asserts the forwarded path, query and body (`assertAllowsForwarding`); every deny case asserts
  the status and exact reason (`assertDenies`).
  - `[ping]`, `[version]`, `[info]`: allowed with the right path; ping headers and version body
    capped when the daemon is newer (1.57 → 1.56) and kept when older (1.47); any query parameter denied.
  - `[events]`: no filters → the owner label filter only; a list label filter and a map label filter
    both merge with the owner label; non-object filters, an invalid label value, non-JSON filters
    are each denied with their exact reason and status; `since`/`until` are forwarded; any other
    parameter denied `unreviewed parameter "x" is not allowed`.
  - Each image route: one allow case with its parameters forwarded; one denial for an unlisted
    parameter. `[image-pull]` without `fromImage` and with `fromSrc`. `[image-tag]` with `repo`/`tag`
    forwarded. `[image-save]` with repeated `names` forwards both in order.
  - `[image-build]`: a build with `dockerfile`, `t`, `pull` forwards; `remote`, `version=2`,
    `session`, `outputs` and `cgroupparent` are each denied as unreviewed; `networkmode` cases:
    empty/`default`/`bridge`/`none` forwarded, `host` denied, `container:other-db` denied (also the
    agent's own container), the agent's network forwarded by full ID, another agent's network denied,
    an unknown network not-found, a malformed name not-found.
  - `[registry-login]`: credentials forwarded; an unreviewed field denied; invalid JSON denied
    malformed; the reason of a denial never contains the password value.
  Run `node --test test/runtime-security/docker-access/request-policy/{daemon,image}-route-policies.test.ts` — fail.

- [x] **Step 2: Implement** both route-policy files and register them. Use the shared leaf modules;
  import no other route-policy module.

- [x] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test` exit 0.

- [x] **Step 4: Format and audit.** `pnpm exec prettier --write` on the new and changed files. Report
  every exported declaration and function over 40 lines with file and line; each new file has a
  header and follows the section order.

- [x] **Step 5: Commit.**
  ```bash
  git add src test
  git commit -m "feat: add Docker route policies for the daemon and images"
  ```
