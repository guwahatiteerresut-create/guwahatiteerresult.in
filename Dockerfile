# syntax=docker/dockerfile:1
FROM node:20-alpine
WORKDIR /app

# dependencies (none in production, but keep the step for future packages)
COPY package*.json ./
RUN npm ci --omit=dev 2>/dev/null || true

# application source
COPY . .

# runtime directories (created on first boot anyway, but make them explicit)
RUN mkdir -p database/backups config data

ENV NODE_ENV=production
EXPOSE 3000

# health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null 2>&1 || exit 1

CMD ["node", "server.js"]
