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
# sandboxed turns (`docker buildx build`, `docker compose build`). The plugins stay only in
# `/usr/local/libexec/docker/cli-plugins`, which the nono profile does not grant the sandbox, so
# sandboxed compose and buildx work only through the per-agent Docker client configuration
# directory's links to them.
COPY --from=docker:29-cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins

# gh runs inside sandboxed turns against the seeded host configuration. The tarballs extract to
# gh_<version>_linux_<arch>/bin/gh.
ARG GH_VERSION=2.108.0
RUN set -eux; \
    arch="$(uname -m)"; \
    case "${arch}" in \
      x86_64|amd64) suffix="amd64"; checksum="09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e" ;; \
      aarch64|arm64) suffix="arm64"; checksum="46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02" ;; \
      *) echo "unsupported build architecture: ${arch}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/gh.tar.gz \
      "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${suffix}.tar.gz"; \
    echo "${checksum}  /tmp/gh.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/gh.tar.gz -C /tmp; \
    install -m 0755 "/tmp/gh_${GH_VERSION}_linux_${suffix}/bin/gh" /usr/local/bin/gh; \
    rm -f /tmp/gh.tar.gz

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

# Seed the host GitHub CLI configuration the integration scenario reads. It lives in the payload
# copied to /opt so the runtime materializes it into the real home. The hosts.yml login holds a
# stub token in the file; no keyring is involved and no network is needed.
RUN mkdir -p /opt/integration-home/.config/gh \
    && printf 'git_protocol: https\nprompt: disabled\n' > /opt/integration-home/.config/gh/config.yml \
    && printf 'github.com:\n    user: integration-user\n    oauth_token: gho_integration_stub_token_0001\n' > /opt/integration-home/.config/gh/hosts.yml \
    && chmod 600 /opt/integration-home/.config/gh/hosts.yml

RUN nono --version \
    && /opt/opencode/bin/opencode --version \
    && node --version \
    && test -f /opt/integration-home/.config/nono/packages/nolabs-ai/opencode/profiles/opencode.json \
    && test -L /opt/integration-home/.config/opencode/plugins/nono-sandbox.ts \
    && docker --version \
    && docker buildx version \
    && docker compose version \
    && gh --version

USER paseo
