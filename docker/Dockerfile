# dsh-ensemble + pinned DSH web UI.
# Bind a concrete interface address inside the container (DSH rejects 0.0.0.0).
# Publish only loopback on the host, e.g. -p 127.0.0.1:3085:3085.
# Do not bake API keys into this image.
#
# Untested in the environment that added this file: that machine had no `docker` command.

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

# Pinned harness. Native addons (node-pty, koffi) may compile if no prebuild matches.
WORKDIR /opt/dsh-runtime
RUN npm init -y >/dev/null \
  && npm install --no-fund --no-audit @deepseek-ai/dsh@0.2.2-rc.5
ENV PATH="/opt/dsh-runtime/node_modules/.bin:${PATH}"

# Plugin files only (see the repo-root .dockerignore).
COPY . /opt/dsh-ensemble
RUN chmod +x /opt/dsh-ensemble/docker/entrypoint.sh \
  && mkdir -p /data/dsh-home /workspace \
  && chown -R node:node /data /opt/dsh-ensemble /opt/dsh-runtime /workspace

ENV DSH_HOME=/data/dsh-home
ENV DSH_PORT=3085
WORKDIR /workspace
USER node

EXPOSE 3085
ENTRYPOINT ["/opt/dsh-ensemble/docker/entrypoint.sh"]
