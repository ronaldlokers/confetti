#!/usr/bin/env bash
set -euo pipefail

# Everything the project pins lives in its own mise.toml — same source of truth
# as host-side work, so the container can't drift from it. Trust first, otherwise
# the install prompts and there is no TTY to answer on.
mise trust --quiet ./
mise install --yes

mise exec -- pnpm install --frozen-lockfile
# Chromium with its system libraries, as CI installs it.
mise exec -- pnpm exec playwright-core install --with-deps chromium

# Local settings for the sidecar PostgreSQL (compose.yaml), written once: never
# overwritten, so your own values survive a rebuild. .env.test is committed.
[ -f .env ] || cat > .env <<ENV
CONFETTI_URL=http://localhost:3000
CONFETTI_DATABASE_URL=postgresql://confetti:confetti@localhost:5432/confetti
CONFETTI_AUTH_SECRET=$(openssl rand -base64 32)
ENV
