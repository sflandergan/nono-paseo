# Disposable acceptance environment for the nono-paseo profile application.
#
# The Paseo image declares /home/paseo as a volume. Testcontainers may use Docker's legacy
# (non-BuildKit) Dockerfile builder, which discards build-time writes to that volume. The runtime
# command therefore materializes the home-directory payload from /opt before the daemon starts.
# BuildKit preserves the payload directly; keeping both paths identical makes the image work with
# either builder.
FROM ghcr.io/getpaseo/paseo:0.21.1@sha256:240bf45867d4f94c58b5aa1293b0199fa5c86cdcb4686d6803a423bd97e2cd2c AS paseo

FROM ghcr.io/nolabs-ai/nono:0.83.0@sha256:e5d5b91dc7a7ade7d413b72cb3d93d69d8a2f0d19610d339895343b3663b510d AS nono

FROM paseo

USER root

# nono 0.83.0 is dynamically linked against the same Debian bookworm libc
# family as the Paseo image.
COPY --from=nono /usr/bin/nono /usr/bin/nono

# The Docker CLI runs inside sandboxed turns and talks to the host daemon only through the
# plugin's per-agent proxy socket.
COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker
# buildx runs on the host side (the plugin writes the buildx builder definition) and inside
# sandboxed turns (`docker buildx build`, `docker compose build`). The Linux CLI reads plugins
# from `/usr/local/lib/docker/cli-plugins`, which the nono profile's system read grant covers;
# `/usr/local/libexec` is not readable inside the sandbox.
COPY --from=docker:29-cli /usr/local/libexec/docker/cli-plugins /usr/local/lib/docker/cli-plugins

ARG OPENCODE_VERSION=2.3.2
RUN set -eux; \
    arch="$(uname -m)"; \
    case "${arch}" in \
      x86_64|amd64) \
        asset="opencode-linux-x64.tar.gz"; \
        checksum="563b5d663637226b6e3bb4bb6803281bc39b0d2cd88db06d674b6420aab009b0" ;; \
      aarch64|arm64) \
        asset="opencode-linux-arm64.tar.gz"; \
        checksum="9d10185acdb72336e086e699ca363a6065f410fd3c1caed0dc8046e95ac06ccb" ;; \
      *) \
        echo "unsupported build architecture: ${arch}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/opencode.tar.gz \
      "https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/${asset}"; \
    echo "${checksum}  /tmp/opencode.tar.gz" | sha256sum -c -; \
    mkdir -p /opt/opencode/bin; \
    tar -xzf /tmp/opencode.tar.gz -C /opt/opencode/bin opencode; \
    chmod 0755 /opt/opencode/bin/opencode; \
    rm -f /tmp/opencode.tar.gz

ENV HOME=/home/paseo
ENV PATH="/home/paseo/.opencode/bin:/opt/opencode/bin:${PATH}"
# The sandbox cannot write under $HOME, so Docker and buildx keep their client configuration in
# the sandbox's writable /tmp instead of the default `$HOME/.docker`.
ENV DOCKER_CONFIG=/tmp/docker-config

# Stage everything that lives below /home/paseo under /opt; the runtime command
# materializes it into the declared volume before starting the daemon.
RUN mkdir -p \
      /fixtures/plugin \
      /work/source \
      /work/worktrees \
      /work/sibling \
      /work/model-logs \
      /opt/integration-home \
    && chown -R paseo:paseo /work /opt/integration-home

USER paseo

# Install the exact tested pack into the real home, including its profile hook
# and OpenCode wiring, then preserve that payload outside the volume. The
# wiring symlinks and hook reference the real /home/paseo paths, which the
# runtime materializes before starting the daemon.
RUN nono pull nolabs-ai/opencode@0.4.2 \
    && cp -a /home/paseo/. /opt/integration-home/

RUN nono --version \
    && /opt/opencode/bin/opencode --version \
    && node --version \
    && test -f /opt/integration-home/.config/nono/packages/nolabs-ai/opencode/profiles/opencode.json \
    && test -L /opt/integration-home/.config/opencode/plugins/nono-sandbox.ts \
    && docker --version \
    && docker buildx version \
    && docker compose version

USER paseo
