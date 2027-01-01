FROM node:22-bookworm-slim
WORKDIR /wdhd
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.26.0 @openai/codex@0.180.0 \
  && codex --version && install -d -m 700 -o node -g node /home/node/wdhd-codex
ENV WDHD_CODEX_HOME=/home/node/wdhd-codex SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --frozen-lockfile
COPY apps/web apps/web
COPY apps/server apps/server
COPY apps/collector apps/collector
COPY scripts/worker.mjs scripts/worker.mjs
COPY packages packages
COPY tsconfig.json .
RUN pnpm build && pnpm build:worker && chown -R node:node out
USER node
ENV HOST=0.0.0.0 TRUST_PROXY=true
CMD ["node","--import","tsx","apps/server/main.ts"]
