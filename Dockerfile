# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS builder

COPY --chown=node:node . .

RUN chown node:node /app

USER node

RUN npm ci --include=dev --no-audit --no-fund

RUN export DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build" \
    && export JWT_CURRENT_KID="build" \
    && export JWT_SECRETS="build:$(node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64url'))")" \
    && npm run build

FROM base AS runner

ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder --chown=node:node /app /app

USER node

EXPOSE 3000

CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
