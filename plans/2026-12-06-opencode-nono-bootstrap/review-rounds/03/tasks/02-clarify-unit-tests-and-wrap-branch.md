# Task 02: Clarify unit-test names and the `wrap` branch

**Objective:** Make three unit-test descriptions state trigger and outcome, and explain at its source
when the `wrap` mismatch branch can occur.

**Findings / requirement IDs:** F5; N18, N19, N20, T02, T32.

**Dependencies:** Task 01 (same files; line numbers below are from before Task 01 and may shift —
locate tests by their current name).

## Files

- `src/runtime-security/profile-application/apply-profile.ts`
- `test/runtime-security/profile-application/apply-profile.test.ts`

Do not modify any other file.

## Background

Paseo's public SDK types `wrap` on `PluginSessionOpenRequest` and documents in
`@getpaseo/plugin` `dist/server/lifecycle.d.ts:67-68`: "A later hook may omit the wrap or return the
same one; a different wrap fails the operation." So another plugin's earlier `agent.open.before`
hook can set `wrap`. The SDK does not establish that an external caller can set it, so the existing
test comment's "or the caller" claim must not stay.

## Steps

- [ ] In `apply-profile.ts`, above the `request.wrap !== undefined` branch (currently `:36`), add one
  short comment stating: an earlier `agent.open.before` hook may already have set `wrap`; the SDK
  requires a later hook to return the same wrap or fail the opening. Do not narrate the code.
- [ ] Rename the test "an invalid Paseo home prevents an OpenCode launch and is not created"
  (currently `:214`) to exactly `an invalid Paseo home prevents an OpenCode launch`. Keep the
  assertion that the missing home is not created.
- [ ] Rename "every OpenCode opening reason and purpose applies the profile" (currently `:267`) to
  `an OpenCode launch gets the profile for every opening reason and purpose`. Keep all assertions.
- [ ] Rename "a wrap set by an earlier hook or caller makes the OpenCode launch fail" (currently
  `:444`) to `a different wrap set by an earlier hook prevents an OpenCode launch`. Rewrite the
  comment above it to cite the SDK contract above and drop "or the caller". Keep every assertion,
  including that `request.wrap` is not mutated.

## Verification

1. `pnpm run typecheck` — exit 0.
2. `pnpm test` — all tests pass; the test count is unchanged from Task 01.
3. `grep -n "or caller\|or the caller" test/runtime-security src` — no hits.

## Commit

```text
docs: explain when an opening already carries a launch wrap
```
