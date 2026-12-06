# Task 08: Complete the authorization-gated local smoke turn

**Objective:** Run one real sandboxed OpenCode turn against the user's local Paseo daemon, but only after explicit authorization; otherwise record the check as blocked.

**Files:**
- No source files. This task changes no tracked files; it records a verification result.

**Interfaces:**
- Consumes: the built `dist/` artifact (Task 04), the installed prerequisites, and the documented setup (Task 07).
- Produces: a recorded smoke-turn result or an explicit blocker.

- [ ] **Step 1: Request explicit authorization**

Ask the user for explicit permission to install the built artifact, enable `nono-paseo`, and run one sandboxed OpenCode turn on their existing daemon. State that this touches their local daemon and that the plugin, nono, the pack, and OpenCode may need to be installed there. Do not proceed on assumed consent.

- [ ] **Step 2: If authorization is not granted, record a blocker and stop**

Write in the handoff report: "Local smoke turn blocked — no explicit authorization to install/enable on the user's daemon. Not a passing check." Do not enable anything on that daemon and do not claim the smoke gate passed. Continue to report the Docker integration results, which already exercised a real sandboxed turn in a disposable daemon.

- [ ] **Step 3: If authorization is granted, install and enable the exact artifact**

Run, targeting the intended daemon:

```bash
pnpm run build
paseo plugin install ./dist
paseo plugin reload nono-paseo
paseo plugin ls nono-paseo
```

Require the exact plugin `nono-paseo` to be `running`. A different plugin or a failed status is a blocker, not a pass.

- [ ] **Step 4: Run one real sandboxed OpenCode turn**

Create one agent in a workspace whose directory is a real project, send a short prompt that writes a file inside that project and reads a path outside the granted scope, and confirm from outside the sandbox that the project file was written and the outside path was denied. Confirm the OpenCode server process has a `nono run` ancestor. Do not log credentials. If prerequisites are missing, stop and report the blocker rather than installing them implicitly.

- [ ] **Step 5: Record the result and restore the prior state**

Report the exact commands, observed outcomes, and whether the plugin was left enabled. If the user asked to restore the prior configuration, disable the plugin using Paseo's controls without uninstalling it. No commit is made for this task unless the user explicitly requests a recorded verification file.
