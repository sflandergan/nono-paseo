# Task 06: Trim README and align terminology

**Objective:** Remove README prose that states only what the plugin does not do, and apply the
"OpenCode runtime directory" term in README and the architecture document.

**Findings / requirement IDs:** F8, F1 (documentation part); T41, N03–N05.

**Dependencies:** Tasks 01 and 03 (final names).

## Files

- `README.md`
- `docs/ARCHITECTURE.md`

Do not modify any other file.

## Steps

- [ ] In `README.md` (line numbers before editing), trim these non-security passages and keep the
  surrounding sentence grammatical: `:20-21` the tail "rather than downloading software, switching
  providers, widening access, or retrying unsandboxed" (keep "refuses the covered launch and reports
  the failed check with a corrective action"); `:78-79` "No whole-Paseo-home, whole-`runtime`, or
  `opencode-home` grant is made."; `:96-97` the sentence "The plugin never creates directories or
  falls back to an ancestor, `/tmp`, or an unsandboxed retry."
- [ ] Keep the disclosures a user needs: the additive read-only grant, the condition under which write
  denial holds, shared `/tmp`, what the sandbox covers, and reachable credentials.
- [ ] Replace "generated OpenCode runtime directory" and the `GENERATED_RUNTIME_DIRECTORY`
  placeholder (`README.md:59,63,72,76,86`) with "OpenCode runtime directory" and
  `OPENCODE_RUNTIME_DIRECTORY`; the heading becomes "Paseo home and the OpenCode runtime
  directory". Apply the same term at `docs/ARCHITECTURE.md:14`.
- [ ] Re-read both files in full. Every behavioral claim must still match `src/`: the launch prefix
  is still exactly `--workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY --`,
  and the README prefix example matches `nono.ts`. Remove duplicated or stale sentences you find;
  do not add status, versions or issue links.
- [ ] `grep -n -i "generated\|bridge" README.md docs/ARCHITECTURE.md` — the only acceptable hits are
  "`dist/` is generated" statements about the build output.

## Verification

Documentation-only: no application checks. Record the grep result and the comparison of the README
launch prefix against `nono.ts`.

## Commit

```text
docs: trim README non-goals and align the OpenCode runtime directory term
```
