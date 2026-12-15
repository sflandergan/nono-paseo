# ADR 0003 — Mediate Docker access through a per-agent filtering proxy

Status: Accepted 2026-12-12.

## Context

Issue #14: sandboxed agents cannot run Docker-based tests because nono denies the Docker
socket. Granting the socket would let any container bind-mount host paths (for example `$HOME`),
which on Docker Desktop reach the real host filesystem through the VM's file sharing. Privileged
containers, host namespaces, exec into other containers, and mounting the socket into a container
are equivalent escapes. Docker access must not widen the file access nono enforces.

nono offers no mediation for this: its network proxy filters by domain and method/path, never by
request body, and its maintainers recommend either no Docker or granting the raw socket. Existing
socket proxies either filter by path only (Tecnativa, linuxserver), allow bind mounts
(logxel/docker-socket-proxy), lack an ownership model, or (Sockguard) are unverified on macOS and
would run as a separate process or container reachable only over TCP from the macOS host. A
dedicated VM without host file sharing is airtight but replaces rather than complements nono and
adds a heavy host dependency.

## Decision

The plugin runs one in-process Docker daemon proxy per agent on a plugin-owned unix socket outside
every sandbox grant. Launches of supported providers receive a connect-only grant for that socket
and `DOCKER_HOST` pointing at it; the real daemon socket is never granted. The proxy is default-deny: it parses
bodies with exact-case keys, rejects case-variant and duplicate keys and unreviewed fields,
forwards its own re-serialised body, refuses every host bind mount, privileged mode, added
capabilities, devices and host namespaces, and restricts operations to agent Docker objects
recorded on the host side (labels are informational only). Only the legacy builder is supported.
Agent Docker objects persist across openings and are removed when the agent is archived.

## Consequences

- On macOS, where the sandbox already cannot connect to the raw socket, the proxy is the only path
  to Docker.
- On Linux, nono does not mediate pathname unix-socket connects by default, so a sandbox whose user
  can reach `/var/run/docker.sock` can still bypass the proxy. This gap predates the feature and is
  deliberately left out of scope to avoid a general socket lockdown; it is tracked in #21.
- The proxy is trusted host code with root-equivalent daemon access; its policy is the only
  barrier and is tested against known bypasses (case-variant keys, `HostConfig.Mounts`, volume
  driver options).
- No host bind mounts and no BuildKit in this version; both are possible later extensions.
- Containers keep running while an agent is closed but not archived.
