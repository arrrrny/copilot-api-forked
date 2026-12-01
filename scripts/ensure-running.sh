#!/bin/bash
# launchd entrypoint for com.copilot-api-forked.
#
# Runs the server straight from `src/` so a `git pull` takes effect on the next
# restart: no build step in the login path, and no stale `dist/` bundle serving
# yesterday's code. (A `bun run build` here looked harmless and was not —
# tsdown hung under launchd and left the agent without a server.)
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

export PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/Users/arrrrny/.bun/bin"
export NODE_ENV=production
export NODE_USE_SYSTEM_CA=1

if [ ! -d node_modules/hono ]; then
  echo "[ensure-running] node_modules missing - installing dependencies..."
  bun install
fi

exec bun run src/main.ts start
