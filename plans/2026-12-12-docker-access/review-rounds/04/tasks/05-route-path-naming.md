# 05 — Route path naming

**Objective:** `docker-route-path.ts` reads in the route policy's own terms — route path,
placeholder, image placeholder, malformed target — so each function's job is clear from its name.

**Branch:** `feature/14-docker-access`.

**Findings:** F5 (low). Threads 4936229648, 4936244159, 4936253842, 4936258160, 4936267767,
4936285728, 4936294958, 4936297578, 4937460363.

**Dependencies:** task 04 (uses `kind` on `DockerRoutePathMatch`). Behaviour-preserving.

**Files (modify):**
- `src/runtime-security/docker-access/request-policy/docker-route-path.ts`
- `test/runtime-security/docker-access/request-policy/docker-route-path.test.ts`
- callers of renamed exports (`docker-route-policy.ts`, `docker-request-policy.ts`) if any export
  is renamed

## The problem

A Docker route policy calls its path `route.path`, but this module calls it `template`. Other
names do not say what they hold:

| Location | Current | Replace with |
|---|---|---|
| `:47-48` | `matchDockerRoutePath(template, …)` | parameter `routePath` |
| `:51`, `:197` | `tokens`, `templateTokens` | `routePathTokens` |
| `:76` | `dockerRoutePathsOverlap(left, right)` | `(firstRoutePath, secondRoutePath)` |
| `:79-80` | `leftStar`, `rightStar` | `firstImageIndex`, `secondImageIndex` (index of `{image...}`) |
| `:147-150` | `parseObjectPlaceholder(token, value)` → `{ target } \| { reason } \| null` | `parseTargetDockerObject(placeholder, segment)` → `TargetDockerObject \| MalformedTarget \| null`, with a private `interface MalformedTarget { readonly malformed: string }` (the reason) |
| `:177` | `matchImageTemplate` | `matchImageRoutePath` |
| `:209` | `starTemplateOverlapsFixed(fixed, starTemplate, starIndex)` | `imageRoutePathOverlapsFixed(fixedTokens, imageTokens, imageIndex)` |
| `:224` | `twoStarTemplatesOverlap(left, right, leftStar, rightStar)` | `imageRoutePathsOverlap(first, second, firstImageIndex, secondImageIndex)` |

## Design

- Apply the renames above. The `{image...}` constant stays `IMAGE_PLACEHOLDER`.
- `parseTargetDockerObject` documents: "`null` when `placeholder` is a literal token; otherwise
  the target the segment names, or why the segment cannot name one." Callers branch on `null`,
  then on `"malformed" in` → replace with a small `isMalformedTarget` guard, or return a tagged
  union `{ kind: "target", target } | { kind: "malformed", reason }`. Pick the tagged union for
  consistency with task 04.
- Add a one-sentence comment above each overlap helper explaining the comparison:
  - `imageRoutePathOverlapsFixed`: "A fixed path overlaps an image route path when it is long
    enough for `{image...}` to take at least one segment and its first and last tokens are
    compatible with the image path's prefix and suffix."
  - `imageRoutePathsOverlap`: "Two image route paths overlap when their shared-length prefixes
    and shared-length suffixes are compatible; `{image...}` absorbs the rest of either."
- Update the module header and `matchDockerRoutePath`'s JSDoc to say "route path" instead of
  "template".
- Test titles in `docker-route-path.test.ts`: replace "template" with "route path" (e.g. "a route
  path matches literal segments and an object placeholder"); no other change.

## Steps

- [ ] **Step 1: Rename** per the design.
- [ ] **Step 2: Verify.** `grep -n -i "template\|star" src/runtime-security/docker-access/request-policy/docker-route-path.ts test/runtime-security/docker-access/request-policy/docker-route-path.test.ts`
  prints nothing. `pnpm run typecheck`, `pnpm test`, `pnpm run format`, `pnpm run format:check`
  all exit 0.
- [ ] **Step 3: Commit.**
  ```bash
  git add src/runtime-security/docker-access/request-policy test/runtime-security/docker-access/request-policy
  git commit -m "refactor: name Docker route path matching in route-path terms" \
    -m "template, left/right, and star hid what the functions compare; the module now uses the route policy's own route path vocabulary and names the malformed-target result."
  ```
