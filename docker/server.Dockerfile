# The app as it would run for real: the code is built once and copied in, and nothing is mounted.
FROM node:24-slim AS api-build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY api/package.json api/package-lock.json ./
RUN npm ci
COPY api/ ./
RUN DATABASE_URL=postgresql://nobody@nowhere/none npx prisma generate && npm run build

FROM node:24-slim AS api
ENV NODE_ENV=production
RUN mkdir -p /data/files && chown node:node /data/files
WORKDIR /app
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=api-build /app/dist ./dist
USER node
CMD ["node", "dist/main"]

FROM node:24-slim AS web-build
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# The one door: it serves the app, and shares the API among the servers behind it.
FROM caddy:2-alpine AS door
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/dist /srv
