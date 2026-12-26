# ── Dependencies ────────────────────────────────────────────────────────
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ── Build ───────────────────────────────────────────────────────────────
FROM node:20-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ── Runtime ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    BACKEND_URL=http://backend:8000

RUN addgroup -S avel && adduser -S avel -G avel
COPY --from=builder --chown=avel:avel /app/node_modules ./node_modules
COPY --from=builder --chown=avel:avel /app/.next ./.next
COPY --from=builder --chown=avel:avel /app/package.json ./package.json
COPY --from=builder --chown=avel:avel /app/next.config.mjs ./next.config.mjs
COPY --from=builder --chown=avel:avel /app/server.mjs ./server.mjs
COPY --from=builder --chown=avel:avel /app/public ./public

USER avel
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/login || exit 1

CMD ["node", "server.mjs"]
