#!/usr/bin/env bash
set -euo pipefail

# Everything the project pins lives in its own mise.toml — same source of truth
# as host-side work, so the container can't drift from it. Trust first, otherwise
# the install prompts and there is no TTY to answer on.
mise trust --quiet ./
mise install --yes

# The host's Docker socket keeps the host's group id. Give the user a group with
# that id, so the backup unit test can run `docker` without sudo (new shells).
socket_gid=$(stat -c %g /var/run/docker.sock)
if ! getent group "$socket_gid" >/dev/null; then sudo groupadd --gid "$socket_gid" docker-host; fi
sudo usermod -aG "$(getent group "$socket_gid" | cut -d: -f1)" "$(id -un)"

mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm exec playwright-core install chromium

# Local settings for the sidecar PostgreSQL (compose.yaml), written once: never
# overwritten, so your own values survive a rebuild.
secret() { openssl rand -base64 32 2>/dev/null || head -c 32 /dev/urandom | base64; }
[ -f .env ] || cat > .env <<ENV
CONFETTI_URL=http://localhost:3000
CONFETTI_DATABASE_URL=postgresql://confetti:confetti@localhost:5432/confetti
CONFETTI_AUTH_SECRET=$(secret)
ENV
[ -f .env.test ] || cat > .env.test <<ENV
CONFETTI_DATABASE_URL=postgresql://confetti:confetti@localhost:5432/confetti_test
CONFETTI_AUTH_SECRET=$(secret)
ENV
