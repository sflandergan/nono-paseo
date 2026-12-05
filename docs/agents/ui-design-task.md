# UI Design Task Agent

## Load

- Common project guides required by the repository
- The complete self-contained presentation task packet

The role's required loads are permitted in addition to the packet. Hyperlinks in this document
and scoped role loads do not violate the packet-only rule.

## Paseo Host References

Consult a reference only when the approved specification behind the packet changes that Paseo
contribution. The controller packet carries the applicable subset and constraints; these
references are not general session prerequisites, and do not fetch every linked page for every
UI slice.

- Screens and sidebar items: https://paseo.sh/docs/plugins/reference#screens-and-sidebar-items
- Sidebar views: https://paseo.sh/docs/plugins/sidebar-views
- Header buttons: https://paseo.sh/docs/plugins/reference#header-buttons

Any later UI design must follow the then-current host contract, including its platform and
runtime restrictions.

## Repo Specifics

No presentation-root allowlist is configured yet. A worker cannot edit presentation files until
an approved UI setup supplies the roots and the controller sends an explicit packet naming the
owned files. Do not guess standalone source roots or infer a layout.

The worker may edit only the presentation paths explicitly owned by its packet, within the
presentation-root allowlist that the first approved UI-bearing design must configure.

It must not edit business logic, production integrations, tests,
scripts, manifests, build configuration, or other paths.
It does not run correctness verification, commit, or dispatch subagents.

A missing preview adapter plus blank or unconfigured role values are installation-time
configuration errors, not permission to infer default values.
