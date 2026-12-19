# ADR 0004 — Support BuildKit through per-agent rootless Docker builders

Status: Accepted 2026-12-16.

## Context

Issue #20: ADR 0003 allowed only the legacy builder, so `docker buildx build`, which always uses
BuildKit, fails inside agents. The daemon's built-in BuildKit is reached over `/grpc` and
`/session`, HTTP/2 tunnels carrying gRPC. Build requests can ask for entitlements
(`security.insecure`, `network.host`, `device`) that escape the sandbox, and frontends named by
`# syntax=` generate build steps inside the daemon that a proxy never sees. Mediating `/grpc` would
add an HTTP/2, gRPC, and protobuf parser to the trusted proxy and still rely on BuildKit's own
entitlement check, which has been bypassed before (CVE-2024-23653).

## Decision

The daemon's `/grpc` and `/session` stay refused. Each agent instead gets its own Docker builder: a
rootless BuildKit container the plugin creates on the agent's behalf. It is one of the agent's Agent
Docker objects, and buildx reaches it with the `remote` driver over `docker-container://`, that
is, through an exec into a container the agent owns. A build step that escapes BuildKit lands in an
unprivileged container, not in the daemon.

Rootless BuildKit needs a user namespace, which Docker's default seccomp profile blocks and which
Ubuntu's AppArmor user-namespace restriction (`kernel.apparmor_restrict_unprivileged_userns`, on by
default since 24.04) also denies under Docker's default AppArmor profile, so the builder runs with
`seccomp=unconfined` and `apparmor=unconfined` and nothing else widened: non-root, no added
capabilities, no host mounts, its own network namespace. Only the plugin sets those options;
agents still cannot request them for their own containers. Builders are per agent rather than shared, because
`--oci-worker-no-process-sandbox` lets a build step interfere with others in the same builder and
a shared builder would need an exec exception for a container the agent does not own.

## Consequences

- A malicious build step can reach kernel interfaces that the default seccomp and AppArmor
  profiles hide, such as user namespaces, mounts, and nf_tables. Escaping the builder then requires
  a kernel exploit against the Docker host or VM kernel. A custom seccomp profile could narrow
  this later but must allow user namespaces anyway.
- On Ubuntu 24.04 hosts the builder also needs the host to allow unprivileged user namespaces (the
  `kernel.apparmor_restrict_unprivileged_userns` sysctl set to 0, or an AppArmor profile granting
  `userns` to rootlesskit); the container's seccomp and AppArmor options do not bypass the host
  restriction. Without it the builder exits at start and builds fail. CI sets the sysctl on its
  runner.
- Each agent's build cache is separate and starts cold; built images are copied into the daemon
  through `POST /images/load`.
- A launch with a buildx builder definition points `DOCKER_CONFIG` at the per-agent buildx
  directory. The sandboxed client therefore does not see the host user's Docker client
  configuration, so stored registry credentials and plugin directories configured there are
  unavailable inside the sandbox.
- The legacy `POST /build` route is unchanged for clients that call it directly.
