# 06 — Strict JSON via lossless-json

**Objective:** Request bodies and event filters are parsed by `lossless-json` behind a small `strict-json.ts` module, replacing the hand-written parser while keeping every guarantee its tests prove.

**Branch:** `feature/14-docker-access`.

**Findings:** F3 (`checked-json` naming); feedback T-checked-json:1/34. Operator chose `lossless-json`.

**Files:**
- Modify: `package.json` — add runtime dependency `"lossless-json": "4.3.4"` (exact version) with `pnpm add lossless-json@4.3.4`; `pnpm-lock.yaml` updates
- Rename: `src/runtime-security/docker-access/checked-json.ts` → `strict-json.ts` (`git mv`), contents replaced
- Rename test: `checked-json.test.ts` → `strict-json.test.ts` (`git mv`)
- Modify: importers (`policy.ts`, `resource-rules.ts`, and all `isJsonObject` users)

**Dependencies:** task 02.

## Facts checked in review (lossless-json 4.3.4)

- `parse(text, reviver?, options?: { parseNumber?, onDuplicateKey? })`.
- Default: throws on a duplicate key **unless both values are equal** — `{"a":1,"a":1}` is accepted.
- Objects get a null prototype; a `__proto__` key stays an ordinary own field.
- No depth limit: 5,000 nested arrays throw `RangeError: Maximum call stack size exceeded`.
- Error messages echo input (e.g. `Expected end of input but got 'x'`, `Duplicate key 'a'`).
- Numbers are `LosslessNumber` unless `parseNumber: Number` is passed.
- The bundle is ESM and must be inlined by esbuild into `dist/` (it is not a host module).

## Design

```ts
/** Parses one JSON request body strictly; throws a generic `Error("malformed JSON body")` or
 *  `Error("repeated field in JSON body")` — never echoing input. */
export function parseStrictJson(text: string): unknown;
export function isJsonObject(value: unknown): value is Record<string, unknown>;
```

- Call `parse(text, null, { parseNumber: Number, onDuplicateKey: () => { throw repeated(); } })`
  so that equal-value duplicates are also refused (the checker and the daemon must never be able to
  disagree, and the stricter rule keeps today's behaviour). If 4.3.4 does not call
  `onDuplicateKey` for equal values, add a test showing it and report back instead of weakening the
  rule.
- Before parsing, reject nesting deeper than 100 with a linear scan that counts `{`/`[` outside
  strings (track string state and escapes); this also prevents the stack overflow.
- Wrap every library error into the generic errors above.
- Module JSDoc says why strict parsing exists: `JSON.parse` keeps the last of repeated keys, so the
  policy and the daemon could read different values.

## Steps

- [x] **Step 1: Move the tests and add cases.** Keep all six existing tests (renamed import).
  Add "a field repeated with the same value is refused" (`{"a":1,"a":1}`) and
  "very deep nesting is refused without exhausting the stack" (5,000 levels).
  Run `pnpm test` — the new cases fail against the old parser only if it lacks them; the renamed
  import fails until step 2.

- [x] **Step 2: Add the dependency and implement** `strict-json.ts` per the design. Update
  importers; `grep -rn "checked-json\|parseCheckedJson\|CheckedJson\|checked JSON" src test` prints nothing
  (rename `MAX_CHECKED_BODY_BYTES` → `MAX_STRICT_JSON_BODY_BYTES` and `"checked-json"` body handling
  → `"strict-json"`).

- [x] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, and `pnpm build` exit 0; `dist/` still
  contains only the server entrypoint and the manifest (the library is bundled in).

- [x] **Step 4: Commit.**
  ```bash
  git add -A package.json pnpm-lock.yaml src test
  git commit -m "refactor: parse Docker request bodies with lossless-json"
  ```
