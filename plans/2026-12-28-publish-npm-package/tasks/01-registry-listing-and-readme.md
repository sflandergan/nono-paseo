# Task 01: Registry listing and README install path

**Objective:** `OVERVIEW.md` tells registry readers what the plugin does, what it needs, what an
agent can reach, and where its limits are; `README.md` installs the plugin from npm on its first
screen.

**Depends on:** None

**Files:**
- Create: `OVERVIEW.md` — the registry listing page, copied into the package by Task 02
- Modify: `README.md` — npm install first, source build for contributors, working links on npm

**Declarations:** None

**Flow:**

`OVERVIEW.md` covers, in this order, and nothing else:

1. **Purpose:** runs Paseo's built-in OpenCode provider under nono, with filtered Docker access per
   agent and Playwright Chromium support on macOS; only that provider is supported.
2. **Prerequisites:** nono and OpenCode on the daemon host; Docker optional (without a usable
   socket an agent still opens, without Docker access).
3. **Automatic pack pull:** on the first launch of a supported provider without the
   `nolabs-ai/opencode` pack, the plugin runs `nono pull nolabs-ai/opencode`; say what it downloads
   (the signed official pack), that installing and preparing it can run pack hooks and change the
   user's OpenCode configuration, and that running the command beforehand avoids the automatic pull.
4. **Effective access**, as a list:
   - **Profile:** the official OpenCode profile with its own grants. On macOS, the plugin's OpenCode
     Playwright profile extends it so that Playwright's Chromium browsers can start; an agent can
     claim one of their service names and disrupt a Playwright browser outside the sandbox. WebKit
     and other browsers are not covered.
   - **Files:** the workspace directory and `/tmp` read-write, where `/tmp` is shared between
     agents; the OpenCode runtime directory read-only.
   - **Linked worktrees:** write access to the git common directory. The agent can change or damage
     shared git history, and later host git runs the shared git configuration and hooks it wrote.
   - **GitHub:** the host's GitHub CLI configuration directory read-only; the agent can read the
     `gh` credential and act within its scopes.
   - **Docker:** access through the per-agent Docker daemon proxy, confined to the agent's own
     Docker objects and Docker workspace mounts; read-write access to the agent's Docker client
     configuration directory and buildx directory; image builds can read any image in the host's
     Docker daemon whose name they know.
5. **Limitations:** on Linux a sandbox whose user can reach the raw Docker socket can bypass the
   proxy (#21); credentials reachable through the workspace, `/tmp`, pack grants, or the process
   environment stay readable (#6, #33); Paseo's own host tools run outside the sandbox.

Constraints on wording: no install commands, badges, contributor section, or license section; it
must not suggest stronger isolation than the plugin provides (the sandbox covers the launched
OpenCode server and its descendants only).

`README.md` changes:

1. After the introduction, an **Install** section leads with
   `paseo plugin install npm:@sflandergan/nono-paseo`, states that `npm` must be on the Paseo
   daemon's `PATH`, and explains updates with `paseo plugin update` plus the existing
   enable/disable controls and reopen lifecycle.
2. Switching from a directory install: remove the directory-installed plugin first
   (`paseo plugin remove nono-paseo`) because both installs use the same plugin id, then run the
   npm install. Existing directory installs are not migrated automatically.
3. The current "Build and install" section becomes **Building from source** for contributors: same
   commands, framed as a source build, and its statement about `dist/` updated to the seven files
   the package contains (entrypoint, manifest, generated `package.json`, `OVERVIEW.md`, `README.md`,
   `LICENSE`, `THIRD-PARTY-NOTICES`).
4. Every relative link to a repository document (the six `docs/...` links today) becomes an
   absolute `https://github.com/sflandergan/nono-paseo/blob/main/...` URL (anchors preserved), so
   links also work on the npm package page, where this file is rendered.
5. Everything else — prerequisites, effective access, Docker, verification — stays word-for-word
   except for the link fixes.

**Test scenarios:** None

**Constraints:**
- Issue links in `OVERVIEW.md` are absolute GitHub issue URLs (e.g.
  `https://github.com/sflandergan/nono-paseo/issues/21`), never relative paths.
- Do not restate access more strongly than `README.md`'s Effective filesystem access section;
  `OVERVIEW.md` is a summary of it, not a second specification.

**Verify:** Read both files top to bottom: the npm install command appears before Prerequisites in
`README.md`, `OVERVIEW.md` has no install command, and `grep -n '](docs/' README.md OVERVIEW.md`
returns nothing. Documentation-only task; no application checks.

**Commit:** `docs: add registry listing and npm install instructions (#56)`
