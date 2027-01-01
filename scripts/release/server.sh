#!/usr/bin/env bash
set -euo pipefail
mkdir -p out/release
# Only ship tracked deployment sources. Never include local config, databases or build caches.
git archive --format=zip --output=out/release/WDHD-server.zip HEAD -- \
  .env.example .dockerignore Dockerfile compose.yaml HOSTING.md pnpm-lock.yaml package.json \
  pnpm-workspace.yaml tsconfig.json scripts/configure.mjs scripts/worker.mjs packages \
  apps/server apps/collector apps/web
git archive --format=zip --output=out/release/WDHD-integrations.zip HEAD -- integrations README.md
cp out/wdhd-worker.cjs out/release/
