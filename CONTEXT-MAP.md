# Context map

## Contexts

- [Runtime Security](docs/contexts/runtime-security/CONTEXT.md) — the provisional context for
  profile application, profile management, resource isolation, and credential protection.

There is currently one context. Future feature areas are not automatically separate bounded
contexts; revisit their boundaries as their models and ownership become concrete.

## External systems

- Paseo owns workspace and agent lifecycle.
- nono owns security profiles and OS enforcement.
- This plugin integrates those authorities rather than replacing their models.
