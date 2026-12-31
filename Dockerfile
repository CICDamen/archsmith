# syntax=docker/dockerfile:1.7
# The archsmith studio in workspace mode, for running behind a proxy.
# Usage: docker run -v <dir>:/workspace -e ARCHSMITH_ALLOWED_HOSTS=<host> -e CLAUDE_CODE_OAUTH_TOKEN=... -p 4321:4321 <image>
ARG BUN_IMAGE=oven/bun:1.3.5@sha256:e90cdbaf9ccdb3d4bd693aa335c3310a6004286a880f62f79b18f9b1312a8ec3
ARG NODE_IMAGE=node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298

FROM ${BUN_IMAGE} AS build
WORKDIR /repo
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM ${BUN_IMAGE} AS deps
WORKDIR /repo
COPY package.json bun.lock ./
# Optional dependencies are kept: the Agent SDK ships its Claude Code binary as one.
# bun installs the musl build next to the glibc one; the glibc runtime needs only the latter.
RUN bun install --production --frozen-lockfile \
 && rm -rf node_modules/@anthropic-ai/claude-agent-sdk-*-musl

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOME=/tmp
WORKDIR /app
COPY --from=deps --chown=1000:1000 /repo/node_modules ./node_modules
COPY --from=build --chown=1000:1000 /repo/package.json ./
COPY --from=build --chown=1000:1000 /repo/dist ./dist
USER 1000:1000
EXPOSE 4321
# Works with a read-only root filesystem: the writable paths are /tmp and the /workspace mount.
# ARCHSMITH_ALLOWED_HOSTS names the host the proxy forwards.
# ARCHSMITH_USERNAME and ARCHSMITH_PASSWORD, set together, make the studio ask for a sign-in.
CMD ["node", "dist/cli/main.js", "studio", "/workspace", "--host", "0.0.0.0", "--no-open"]
