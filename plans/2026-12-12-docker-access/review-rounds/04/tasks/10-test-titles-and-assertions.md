# 10 — Test titles and assertions

**Objective:** Every changed test title names the situation and the expected result in plain
words, and each test's assertions prove what its title promises.

**Branch:** `feature/14-docker-access`.

**Findings:** F15 (retitles and assertions), F16 (low). Threads 4937175050, 4937286416,
4937435593, 4937114591, 4937612113, 4937143228, 4937135846, 4937100542, 4937048460, 4937238525,
4937213647, 4937409403, 4937412933, 4937473354, 4937282279, 4937292530, 4937295437, 4937302741,
4937499639.

**Dependencies:** task 09 (files are split and pruned; find tests by title). Test-only.

**Files (modify):** test files under `test/runtime-security/docker-access/` named below and every
file found by the grep in Step 1.

## Rules (from `docs/TESTING.md` and the operator's threads)

- State the result as the client sees it: "is rejected with forbidden status", "is rejected with
  malformed status", "is rejected with not-found status"; not "is denied forbidden".
- No process words: not "reported", "reviewed", "breaks off", "now"; say what happens.
- In files covering several routes, keep the `[route-name]` prefix (task 09).

## Steps

- [ ] **Step 1: Status wording (4937435593).** In every test file, rewrite titles ending in
  "denied forbidden", "denied malformed", "denied not-found" (77 titles at `03f2248`; find with
  `grep -rn "test(.*denied \(forbidden\|malformed\|not-found\)" test/runtime-security/docker-access`)
  to "is rejected with forbidden status" / "malformed status" / "not-found status". Titles that
  just say "is denied" without a status keep their wording.

- [ ] **Step 2: Operator-suggested titles** (apply exactly; adapt only the status wording of
  Step 1 where they overlap):

  | Current title | New title |
  |---|---|
  | "a refused container create never reaches the Docker daemon" | "creation of privileged containers is refused and not forwarded to docker daemon" |
  | `[${route.name}] another container is denied forbidden` | `[${route.name}] another container is denied` |
  | `[${route.name}] an unknown container is denied not-found` | `[${route.name}] an unknown container is rejected with a not-found error` |
  | `[${route.name}] an unlisted query parameter is denied forbidden` (if it survived task 09) | `[${route.name}] an unlisted query parameter is denied` |
  | "[registry-login] reviewed credentials are forwarded as JSON" (task 07 may already have dropped "reviewed") | "[registry-login] credentials are forwarded as JSON" |
  | "[registry-login] an unknown field is refused without echoing the password" | unchanged after task 07 (operator's suggestion) |
  | "[registry] only container-attach and exec-start accept an upgrade, and neither reshapes its reply" | "[registry] only container-attach and exec-start accept an upgrade" — and move the two `daemonResponse` assertions into a new test "[registry] upgrade routes neither filter nor record their reply" so the title still matches its assertions |

- [ ] **Step 3: Unclear or misleading titles.**

  | File | Current | New |
  |---|---|---|
  | proxy (HTTP relay) | "every request on one connection is checked" | "a refused request after an allowed one on the same keep-alive connection is not forwarded" |
  | proxy (reachability) | "an unreachable Docker daemon is reported with its socket path" | "an unreachable Docker daemon is answered with a 502 naming its socket path" |
  | proxy (reachability) | "an unreachable daemon is reported with its reason" | "an unreachable Docker daemon is answered with a 502 naming the failure reason" |
  | proxy (version) | "an unversioned request is forwarded at the older version the daemon reports from its /_ping Api-Version header" | "an unversioned request is forwarded at the daemon's API version when it is older than the reviewed version" |
  | proxy (object changes) | "a container create whose successful reply breaks off still records its anonymous volumes" | "a container create whose successful reply is cut off still keeps its anonymous volumes as agent objects" |
  | proxy (object changes) | "a container create whose successful reply is not JSON still records its anonymous volumes" | "a container create whose successful reply is not JSON still keeps its anonymous volumes as agent objects" |
  | `container-operation-route-policies.test.ts` | `[${route.name}] a name the daemon now resolves to another container is denied` | `[${route.name}] a name that resolves to another agent's container is denied` |
  | `container-operation-route-policies.test.ts` | "[container-list] the agent's rows are whole and other rows keep only the visible fields" | "[container-list] the agent's containers are listed in full and others only by Id, Names, Image, State, and Status" |
  | `container-create-policy.test.ts` | "name and platform are the reviewed query parameters" | "name and platform query parameters are forwarded" |
  | `anonymous-volumes.test.ts` | "complete is pure: it never changes its input and two calls are independent" | "completing a body twice fills each copy from its own reserved names and leaves the reviewed body unchanged" |
  | `docker-object-field-policies.test.ts` | "[agent-container-reference] references come from a name, a short ID, a full ID, and a name with an alias" | "[agent-container-reference] a name, short ID, full ID, or name with an alias is looked up as that container reference" |
  | `docker-object-field-policies.test.ts` | "[agent-container-reference] a malformed container reference names nothing" | "[agent-container-reference] a malformed container reference is not looked up" |
  | `docker-object-field-policies.test.ts` | "[agent-container-reference] a value that is not a string names nothing" | "[agent-container-reference] a value that is not a string is not looked up" |
  | `agent-docker-objects-file.test.ts` | "an unreadable file is treated as empty and reported" | "an unreadable file is treated as empty and logs a warning naming the agent" |

- [ ] **Step 4: Upgrade body assertion (4937175050).** The upgrade-relay test "an upgrade body
  delivered with the headers is checked before the upgrade" only proves the allowed path: it
  would pass if the body sent with the headers were ignored. Keep it, retitled "an allowed upgrade
  body sent with the headers is forwarded and the stream upgrades", and add "an upgrade body sent
  with the headers is checked and a denied body is refused before the upgrade": same raw request
  without `Content-Length`, body `{"Detach":false,"Tty":false,"Unknown":1}` → assert the reply
  starts with `HTTP/1.1 403`, its message is
  `nono-paseo: unknown field "Unknown" in exec-start is not allowed` (check the exact label the
  exec-start route uses in `request-fields.ts`'s reason), and `fakeDaemon.upgrades` is empty.

- [ ] **Step 5: Verify.** `grep -rn "test(.*\(denied \(forbidden\|malformed\|not-found\)\|reported\|breaks off\| now \|reviewed\)" test/runtime-security/docker-access`
  prints nothing. `pnpm run typecheck`, `pnpm test`, `pnpm run format`, `pnpm run format:check`
  exit 0.

- [ ] **Step 6: Commit.**
  ```bash
  git add test/runtime-security/docker-access
  git commit -m "test: name Docker access tests by situation and result" \
    -m "Titles used process words and status jargon, and one upgrade test claimed a check its assertions never exercised."
  ```
