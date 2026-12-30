# Task 03: Split npm package support

**Objective:** `container.ts` only manages the integration container; resolving and validating the
unpacked npm package lives in its own module, with unchanged behaviour.

**Depends on:** None

**Files:**
- Create: `test/integration/support/npm-package.ts` — resolves and validates the unpacked npm package
- Modify: `test/integration/support/container.ts` — imports the package functions instead of
  defining them

**Declarations:**

```ts
// test/integration/support/npm-package.ts (moved from container.ts)
export const PACKAGE_FILES: readonly string[];
export async function resolvePackageDirectory(t: TestContext): Promise<string>;
export function assertBuiltArtifact(packageDirectory: string): void;
```

**Flow:**

```text
pnpm test:integration
└─► startContainer(t) → ContainerHandle (modified)
    ├─► resolvePackageDirectory(t) → packageDirectory (modified)
    │   └─▷ [npm CLI] pack dist/ → tarball
    ├─► assertBuiltArtifact(packageDirectory) (modified)
    └─► configureContainer(..., packageDirectory) → container
        └─► fixtureCopies(packageDirectory) → files to copy
```

1. Move the three declarations above without changing their bodies. `resolvePackageDirectory` still
   prefers `NONO_PASEO_PACKAGE_DIR` and otherwise packs `dist/` itself.
2. Move everything only they use, unexported: `PACKAGE_DIRECTORY_VARIABLE`, `REPOSITORY_ROOT`,
   `DIST_DIR`, `execFileAsync`, `assertPackagedEntrypointMatchesDist`,
   `assertArtifactIsNewerThanSources`, and `findNewestSourceFile`.
3. `container.ts` keeps `INTEGRATION_DIR`, `FIXTURES_DIR`, and `fixtureCopies`, which reads
   `PACKAGE_FILES` from the new module. Remove its unused imports.
4. `startContainer` still resolves and validates the package before building an image or starting a
   container.

**Test scenarios:** None new. The existing integration scenarios and the moved assertions cover the
unchanged behaviour.

**Constraints:**
- `npm-package.ts` must not import `container.ts`, not even for types.
- Follow the file organisation in `docs/CODING_GUIDELINES.md`: a header comment after the imports,
  constants, exported functions, then private helpers below their callers. Update the header comment
  of `container.ts` if it no longer fits.
- Keep the error messages unchanged.
- `container.ts` may stay slightly above 250 lines. If it does, record the reason in the handoff:
  what remains is one concern, the container's lifecycle and configuration.
- `configureContainer` is already over 40 lines and is not changed here.

**Verify:** `pnpm run typecheck && pnpm test && pnpm run format:check && pnpm build &&
pnpm test:integration`. If Docker is unavailable, report the integration suite as not run; the task
is then verified only by a green CI `integration` job.

**Commit:** `test: separate npm package checks from the container setup (#56)`
