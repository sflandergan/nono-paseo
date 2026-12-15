# 09 — Docker API path and Docker route path

**Objective:** Request paths are parsed in one module and matched to Docker route paths in
another; the object a route acts on is a **target Docker object**; the pipeline's names say what
each value is.

**Branch:** `feature/14-docker-access`.

**Findings:** F10 (threads 4921174121, 4921179310, 4921185720, 4921206861), F11 (threads
4921234787, 4921239290, 4921250392, 4920966798).

**Dependencies:** tasks 01–08. No behaviour change.

**Files:**
- delete (`git rm`) `src/runtime-security/docker-access/request-policy/docker-path.ts` and
  `test/runtime-security/docker-access/request-policy/docker-path.test.ts`
- new `request-policy/docker-api-path.ts`, `request-policy/docker-route-path.ts`, and the tests
  `docker-api-path.test.ts`, `docker-route-path.test.ts`
- modify `request-policy/docker-route-policy.ts`, `docker-field-policy.ts`,
  `docker-request-policy.ts`, `resolved-docker-objects.ts` users, the route policies that read the
  path object (`volume-`, `container-operation-`, `exec-`, `network-route-policies.ts`), the proxy
  files under `docker-daemon-proxy/`, `anonymous-volumes.test.ts`
- modify `docs/contexts/runtime-security/CONTEXT.md` (new term)

## Operator decisions

- D3: `MatchedRoute` → `DockerRouteMatch`.
- D4: split `docker-path.ts` into `docker-api-path.ts` and `docker-route-path.ts` (not the
  generic "route path template"); `DockerObjectInPath` → `TargetDockerObject`; add the glossary
  term.

## Renames

| Old | New | Where |
|---|---|---|
| `splitDockerPath` | `parseDockerApiPath` | `docker-api-path.ts` |
| `DockerApiPath` `{ denial }` | `{ reason }` | `docker-api-path.ts` |
| `matchPathTemplate` | `matchDockerRoutePath` | `docker-route-path.ts` |
| `pathTemplatesOverlap` | `dockerRoutePathsOverlap` | `docker-route-path.ts` |
| `DockerPathMatch` `{ outcome: "denial"; denial }` | `DockerRoutePathMatch` `{ outcome: "malformed"; reason }` | `docker-route-path.ts` |
| `DockerObjectInPath` | `TargetDockerObject` | `docker-route-path.ts` |
| `MatchedRoute` | `DockerRouteMatch` | `docker-route-policy.ts` |
| `MatchedRoute.objectIndex`, `.objectInPath` | `.targetIndex`, `.target` | `docker-route-policy.ts` |
| `ParsedDockerRequest.matched`, `ReviewedDockerRequest.matched` | `.routeMatch` | `docker-route-policy.ts` |
| `parsed` (parameter of `judgeDockerRequest`) | `request` | `docker-request-policy.ts` |
| `resolved` / `daemon` (`ResolvedDockerObjects` parameters and `DaemonResponseContext.resolved`) | `dockerObjects` | pipeline, `DockerRoutePolicy.decide`, `DockerFieldPolicy.review`/`forward`, field policies, route policies |

`parseDockerApiPath` keeps today's rules: an optional `/vX.Y` prefix, percent-decoded segments, and
a segment that decodes to `/`, `\`, NUL, `.` or `..` is refused, so an encoded separator can never
make the daemon see a different route than the policy checked.

Module headers:
- `docker-api-path.ts`: "Parses a Docker request path into its optional API version and decoded
  segments."
- `docker-route-path.ts`: "Matches a request's decoded path segments to a Docker route's path,
  naming the target Docker object, and detects two Docker route paths that could match the same
  request."

## Glossary (`docs/contexts/runtime-security/CONTEXT.md`, after "Request field")

```markdown
**Target Docker object**:
The container, network, volume, or exec instance a Docker route acts on, as the client named it in
the request path.
_Avoid_: Object in path, path object
```

## Steps

- [ ] **Step 1:** Create the two modules and their tests by moving the existing `docker-path`
  tests (titles unchanged apart from the new names). Delete the old pair with `git rm`.
- [ ] **Step 2:** Apply the renames; `grep -rnE "splitDockerPath|matchPathTemplate|pathTemplatesOverlap|DockerObjectInPath|MatchedRoute|objectInPath|objectIndex" src test`
  prints nothing.
- [ ] **Step 3:** Add the glossary term.
- [ ] **Step 4: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git commit -m "refactor: separate Docker API path parsing from Docker route path matching" \
    -m "docker-path mixed two concerns and its names (object in path, denial, parsed, resolved) did not say what the values are. Adds the target Docker object to the glossary."
  ```
