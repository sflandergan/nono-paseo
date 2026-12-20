# Review-Fix Round 02: Integration proof for Docker CLI parameters (#35)

> **For implementation agents:** Execute this round from the files under `tasks/`.

## Context

Round 01 added a dedicated unit test for `version=1` forwarding. The original feature's live validation (plugin reload, fresh sandboxed agent running `docker images`, a `FROM scratch` legacy build, and a direct `POST /build?version=2` refusal) was deferred as an operator-run pre-merge step. The Docker integration suite already performs the disposable-daemon reload + real sandboxed turn composition (`pnpm test:integration`, `docs/TESTING.md`), but no scenario exercises these parameters: `docker images` is never run in a sandboxed turn, and the plain `docker build` in `docker-builds.ts` routes through visible buildx to the per-agent builder, never the legacy builder. This round adds the missing assertions so CI proves the #35 parameters end-to-end (real CLI → daemon proxy → daemon).

## Task overview

| # | Task | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|---|
| 01 | Prove CLI parameters in the docker-access integration scenario | Sandboxed `docker images` lists images, a `DOCKER_BUILDKIT=0` `FROM scratch` build succeeds via the legacy builder, and a direct `POST /build?version=2` to the proxy socket is refused 403 | `test/integration/scenarios/docker-access.ts` | `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration` | [tasks/01-integration-cli-parameter-probes.md](tasks/01-integration-cli-parameter-probes.md) |

## Verification baseline

Per `docs/TESTING.md` gate order: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration`. Report any command that cannot run as unavailable with the exact command, exit code, and blocker; never substitute another run.
