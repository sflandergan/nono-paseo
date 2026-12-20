# Task 05 — Document the GitHub CLI configuration read grant

**Objective:** State the grant, its accepted exposure, and its limits in the README, the
architecture doc, and the profile-application feature map, and manually verify the macOS
keychain path the integration suite does not cover.

**Dependencies:** Tasks 01-04 (the documented behavior must exist before it is described). The
glossary term in `docs/contexts/runtime-security/CONTEXT.md` and ADR 0005 already landed with
the spec; this task does not change them.

**Files:**

- Modify: `README.md` (launch prefix, effective filesystem access list, new GitHub CLI block)
- Modify: `docs/ARCHITECTURE.md` (Ownership list)
- Modify: `docs/features/profile-application.md` (intro, package list, ADR 0005 bullet)

**Interfaces:**

- Consumes: the behavior from Tasks 01-04 and the wording limits from the spec's Documentation
  section.
- Produces: documentation only; no code or test changes.

- [ ] **Step 1: Update the README**

1. Replace the launch prefix (currently lines 69-72):

   ```text
   <nono> run --silent --profile nolabs-ai/opencode
     --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY [--allow GIT_COMMON_DIRECTORY] [--allow-unix-socket DOCKER_PROXY_SOCKET] --
   ```

   with (the buildx grant is already emitted by the launch builder and is now shown so the
   prefix matches the actual vector, in the spec's grant order):

   ```text
   <nono> run --silent --profile nolabs-ai/opencode
     --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY [--allow GIT_COMMON_DIRECTORY] [--read GITHUB_CLI_CONFIGURATION_DIRECTORY] [--allow BUILDX_DIRECTORY] [--allow-unix-socket DOCKER_PROXY_SOCKET] --
   ```

2. In the "Effective filesystem access is the union of:" list, insert this bullet immediately
   after the OpenCode runtime directory bullet (currently lines 80-81):

   ```markdown
   - Read-only access to `GITHUB_CLI_CONFIGURATION_DIRECTORY`, the host directory where `gh` keeps
     its settings and account login, when it exists outside `ROOT` (see GitHub CLI below).
   ```

3. Insert this block after the paragraph `A normal repo-root workspace keeps broader access,
   because its `.git` directory already sits inside `ROOT`.` and before the paragraph beginning
   `` `/tmp` and the pack's temporary paths are shared ``:

   ```markdown
   GitHub CLI (`gh`) in a sandboxed agent:

   - **Works:** read commands against your existing host login — for example `gh auth token`,
     `gh config get`, and `gh api` — including the token gh stores in the macOS keychain item gh
     itself created, with no keychain prompt. The plugin never reads, handles, logs, or writes the
     token.
   - **Accepted exposure:** the agent can read your gh credential (for example with
     `gh auth token`) and act as you on GitHub within that token's scopes. This is the exposure
     Paseo has without this plugin; keeping the credential out of the sandbox is tracked separately
     ([#33](https://github.com/sflandergan/nono-paseo/issues/33)).
   - **Refused by design:** commands that change the login or configuration (`gh auth login`,
     `gh auth switch`, `gh auth logout`, `gh config set`) fail with a permission error, because
     the grant is read-only.
   - **Limitations:** a login stored in a Linux or WSL2 Secret Service keyring is not reachable
     from the sandbox (`hosts.yml` storage works), and a file inside the directory that is a
     symbolic link to a file outside it (for example a dotfiles-managed `hosts.yml`) is not covered
     by the grant.

   The decision is recorded in
   [ADR 0005](docs/adr/0005-read-only-github-cli-configuration.md).
   ```

- [ ] **Step 2: Update the architecture doc and feature map**

In `docs/ARCHITECTURE.md`, replace the Ownership bullet's grant list (currently lines 15-19):

```markdown
- **nono-paseo:** Selecting the openings of supported providers; supplying the workspace scope, the
  OpenCode runtime directory, and git access for linked worktrees (git common directory
  read-write); checking prerequisites; pulling the missing official pack once; running the
```

with:

```markdown
- **nono-paseo:** Selecting the openings of supported providers; supplying the workspace scope, the
  OpenCode runtime directory, git access for linked worktrees (git common directory read-write),
  and read-only access to the GitHub CLI configuration directory; checking prerequisites;
  pulling the missing official pack once; running the
```

In `docs/features/profile-application.md`:

1. In the intro paragraph, insert this sentence after `Failed discovery grants nothing and
   never refuses the launch.`:

   ```text
   It also grants read-only access to the host's GitHub CLI configuration directory when it
   resolves outside the scope, so sandboxed `gh` can use the user's existing login; failed
   resolution grants nothing and never refuses the launch.
   ```

2. In "Main Packages and Entry Points", extend the profile-application description (currently
   lines 16-18) by replacing `git directory resolution, prerequisite` with
   `git directory resolution, GitHub CLI configuration directory resolution, prerequisite`.

3. In "Non-obvious Decisions", append this bullet after the ADR 0002 bullet:

   ```markdown
   - [ADR 0005](../adr/0005-read-only-github-cli-configuration.md) — the host's GitHub CLI
     configuration directory is granted read-only so sandboxed `gh` works with the user's login,
     accepting that the agent can read the credential until #33 provides credential protection.
   ```

- [ ] **Step 3: Verify the macOS keychain path manually**

On a macOS host where `gh` is logged in with keychain storage (`gh auth status` succeeds on the
host), with the plugin built from this branch (`pnpm build`, then install/reload as in the
README's "Build and install" section), open an OpenCode agent and run in it:

```text
gh auth token
gh config set git_protocol ssh
```

Expected: `gh auth token` exits 0 and prints the host login's token with no keychain prompt;
`gh config set` fails with a permission error. This path is not covered by the integration
suite (spec: "The macOS keychain path is verified manually"). If no macOS host is available,
record the check as not run in the handoff instead of substituting another run (per
`docs/TESTING.md`, an unavailable check is reported, never skipped silently).

- [ ] **Step 4: Run documentation checks**

This is a documentation-only change, so no application checks apply (`docs/TESTING.md`).

Run: `grep -n "GITHUB_CLI_CONFIGURATION_DIRECTORY" README.md`
Expected: matches in the launch prefix and the effective-access bullet.

Run: `grep -n "GitHub CLI configuration directory" docs/ARCHITECTURE.md docs/features/profile-application.md`
Expected: at least one match in each file.

Run: `grep -n "0005" README.md docs/features/profile-application.md`
Expected: an ADR 0005 link in each file.

- [ ] **Step 5: Commit**

```bash
git add README.md docs/ARCHITECTURE.md docs/features/profile-application.md
git commit -m "Document the GitHub CLI configuration read grant (#32)"
```
