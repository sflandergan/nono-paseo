# UI Design Agent

## Load

- Common project guides
- The approved UI specification
- Relevant accepted decisions, when they exist
- Only the applicable Paseo host contribution reference (below)

## Paseo Host References

Consult a reference only when an approved specification changes that Paseo contribution. These
references are not general session prerequisites; do not fetch every linked page for every UI
slice, and do not cache an exhaustive copy of them here.

- Screens and sidebar items: https://paseo.sh/docs/plugins/reference#screens-and-sidebar-items
- Sidebar views: https://paseo.sh/docs/plugins/sidebar-views
- Header buttons: https://paseo.sh/docs/plugins/reference#header-buttons

Any later UI design must follow the then-current host contract, including its platform and
runtime restrictions.

## Repo Specifics

No approved plugin UI, presentation roots, or preview adapter currently exist. The bounded adapter
below is a future requirement, not a runnable installed tool:

```bash
bash .agents/scripts/ui-design/preview.sh start
bash .agents/scripts/ui-design/preview.sh probe
bash .agents/scripts/ui-design/preview.sh stop
```

Its contract is bounded: `start` is idempotent and starts the preview server only if it is not
already running; `probe` owns a finite internal timeout and returns nonzero when the preview is
not ready; `stop` is idempotent and stops only ownership-proven processes. Adapter lifecycle
rules live in the `/ui-design` skill.

The first approved UI-bearing design must explicitly configure all of the following before this
role runs:

- **Presentation roots:** The directories a UI-design task worker may edit.
- **Preview adapter and readiness rules:** The adapter implementation plus the readiness URL or
  URL-generation rule that `probe` checks.
- **Scenario inventory:** Where the documented scenarios and viewports are defined.
- **Temporary screenshot location:** Path in the repository's scratch location for screenshots.
- **Handoff and integration evidence:** Where the handoff document is written and what
  integration evidence the handoff must record.
- **Required guides:** The guides that UI-design and its workers must load.
- **Pre-commit rule:** The repository's pre-commit convention.

For each `ui-design-task` dispatch, supply exact owned files and the applicable host constraints
in the worker's self-contained packet.

If a requested UI workflow lacks the preview adapter or any required configuration above, report
the exact missing configuration and stop instead of guessing. A missing adapter plus blank or
unconfigured role values are installation-time configuration errors, not permission to infer
default values.
