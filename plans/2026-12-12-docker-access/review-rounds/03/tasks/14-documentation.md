# 14 — Documentation

**Objective:** The ADR, feature map, architecture, testing, and coding-guideline documents are
short, plain, current, and use the glossary.

**Branch:** `feature/14-docker-access`.

**Findings:** F19 (threads 4906390624, 4906405752, 4906411804, 4906416167, 4906418158,
4906425330, 4906430796, 4906434342, 4906438709, 4906443080, 4920566862, 4920572633, 4920664012),
F14 documentation wording.

**Dependencies:** tasks 01–13 (file names in the docs must match the final tree).

**Files:** `docs/adr/0003-docker-access-through-filtering-proxy.md`,
`docs/features/docker-access.md`, `docs/features/profile-application.md`,
`docs/features/index.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`,
`docs/CODING_GUIDELINES.md`, `README.md`.

Do not edit ADR 0001 or ADR 0002: they are accepted records that predate this PR.

## Changes, by thread

| Thread | File:line at review | Operator remark | Change |
|---|---|---|---|
| 4906390624 | ADR 0003:7 | suggestion | Apply it: "Issue #14: sandboxed agents cannot run Docker-based tests because nono denies the Docker" |
| 4906405752 | feature map:7 | "hardly understandable … better a bullet list" | Rewrite the opening paragraph as a one-sentence summary followed by a bullet list: where the proxy runs and what a launch receives; default deny; strict request bodies; no host bind mounts or privileged containers; names resolved to full IDs; only the agent's Docker objects; no Docker daemon → no Docker access |
| 4906411804 | feature map:22 | "goes far beyond main packages and entry points" | "Main Packages and Entry Points" lists only: `src/index.server.ts`, `docker-access/docker-access.ts`, `docker-access/docker-daemon-proxy/`, `docker-access/request-policy/`, `docker-access/agent-docker-objects.ts`, one line each. This also removes the deleted file names (`docker-routes.ts`, `allowed-fields.ts`, `policy/`, `docker-response-handling.ts`) |
| 4906416167 | feature map:55 | "I don't understand this part" | Replace the streamed-response bullet with: "Long-running replies such as `docker wait` and log streams are passed through as they arrive; only replies the proxy must filter or record are read in full first." |
| 4906418158 | feature map:58 | "Unclear to me" | Replace the upgrade-body bullet with: "For `docker exec` and `docker attach`, the proxy checks the request body before it connects the client to the daemon, even when the body arrives together with the request headers." |
| 4906425330 | ARCHITECTURE:14 | "What are covered openings?" | "Selecting the openings of supported providers" (glossary term from task 11); remove "covered" across `docs/` except ADR 0001/0002 |
| 4906430796 | ARCHITECTURE:16 | "Just delete that part" | Delete "refusing inconsistent launches" |
| 4906434342 | ARCHITECTURE:17 | "Agent docker objects is an internal" | End the nono-paseo ownership line at "running the per-agent Docker daemon proxy and its Docker request policy" |
| 4906438709 | ARCHITECTURE:22 | "Just state which features are registered in the hooks" | Replace "Hook boundary" with: the entrypoint registers `agent.open.before` (Docker access, then profile application) and `agent.archive.after` (Docker access), and its cleanup closes every Docker daemon proxy listener. Nothing else |
| 4906443080 | TESTING:27 | "Unit tests root folder, integration tests root folder. Done" | "Where tests live": two bullets — unit tests `test/runtime-security/`, integration suite `test/integration/` |
| 4920566862, 4920572633, 4920664012 | CODING_GUIDELINES:44, 45, 47 | "Unclear to me" (×3) | Rewrite the three "File organisation" bullets below, keeping them consistent with #25's merged "Domain language and structure" and without repeating it |

Replacement bullets for `docs/CODING_GUIDELINES.md` (adjust only if the merged #25 text already
says the same; then delete the duplicate here):

```markdown
- **Keep a file's sections separate.** Do not mix exported and private declarations, or two
  concerns, in one section of a file.
- **Put a helper used by two modules in its own module.** Both modules import it from there;
  never copy it, and never import it from one of the two modules that use it.
- **Dependencies point one way:** value objects → shared helpers → feature modules → the
  entrypoint. A module never imports a module that imports it, not even for types.
```

Also update any remaining stale file names: `grep -rn "docker-routes\|docker-response-handling\|allowed-fields\|policy/containers\|docker-path\|covered" docs README.md`
prints nothing except ADR 0001/0002.

## Steps

- [ ] **Step 1:** Make the changes in the table.
- [ ] **Step 2:** Run the grep above.
- [ ] **Step 3: Commit.**
  ```bash
  git commit -m "docs: shorten and clarify the Docker access documentation" \
    -m "Addresses the open documentation threads: plain bullet lists, entry points only, no undefined terms such as covered, current file names, and clearer file organisation rules."
  ```

## Verification

Documentation only: no application checks.
