FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps

COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
# Production refuses to boot on single-node JSON file persistence without DATABASE_URL
# unless ALLOW_FILE_PERSISTENCE=true is passed explicitly at deploy time (never baked in).
# Set TRUST_PROXY to your reverse proxy hop count (e.g. 1) behind a load balancer ("true" is rejected).

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/scripts/start-production.mjs ./scripts/start-production.mjs
COPY --from=builder /app/src/server ./src/server
COPY --from=builder /app/src/integrations ./src/integrations
COPY --from=builder /app/src/utils ./src/utils
COPY --from=builder /app/docs/migrations ./docs/migrations

RUN mkdir -p /app/.data && chown -R node:node /app/.data
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "run", "start"]
