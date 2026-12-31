# The app as it runs for real: the code is built once and copied in, and nothing is mounted.
#   api      one server
#   tables   brings the database up to date, then ends
#   web      the door: it serves the app, and shares the API among the servers
FROM node:24-alpine AS node
RUN apk upgrade --no-cache
WORKDIR /app

FROM node AS api-build
RUN apk add --no-cache openssl
COPY api/package.json api/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY api/ ./
RUN DATABASE_URL=postgresql://nobody@nowhere/none npx prisma generate && npm run build

# Only what a running server needs. The tools of the database are optional peers of its client, and stay out.
FROM node AS api-modules
COPY api/package.json api/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --omit=optional --omit=peer --ignore-scripts \
  # The client carries an engine for every kind of database. This one is PostgreSQL.
  && find node_modules/@prisma/client/runtime \( -name '*mysql*' -o -name '*sqlite*' -o -name '*sqlserver*' -o -name '*cockroachdb*' -o -name '*.map' \) -delete

FROM node AS api
LABEL org.opencontainers.image.title="Winky: one server" org.opencontainers.image.source="https://github.com/Zack-River/Winky_Chat_App" org.opencontainers.image.licenses="LicenseRef-All-Rights-Reserved"
COPY LICENSE /LICENSE
ENV NODE_ENV=production
RUN mkdir -p /data/files && chown node:node /data/files && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /opt/yarn*
COPY --from=api-modules /app/node_modules ./node_modules
COPY api/package.json ./
COPY --from=api-build /app/dist ./dist
COPY --chmod=755 docker/keys.sh docker/with-keys.sh /usr/local/bin/
USER node
ENTRYPOINT ["with-keys.sh"]
CMD ["node", "dist/main"]
HEALTHCHECK --interval=10s --start-period=60s --start-interval=1s CMD ["wget", "-qO-", "http://127.0.0.1:4000/api/health"]

FROM node AS tables
LABEL org.opencontainers.image.title="Winky: brings the database up to date" org.opencontainers.image.source="https://github.com/Zack-River/Winky_Chat_App" org.opencontainers.image.licenses="LicenseRef-All-Rights-Reserved"
COPY LICENSE /LICENSE
RUN apk add --no-cache openssl
COPY api/package.json api/package-lock.json ./
# The versions the project is tested with, and nothing else of it.
RUN --mount=type=cache,target=/root/.npm v=$(node -p "require('./package-lock.json').packages['node_modules/prisma'].version") \
  && rm package.json package-lock.json && npm init -y >/dev/null \
  # Two libraries of Prisma have known holes. Neither is reached here, but the fixed ones go in.
  && npm pkg set 'overrides.mysql2=>3.24.6' 'overrides.effect=>3.22.0 <4' && npm install --no-audit --no-fund "prisma@$v"
COPY api/prisma.config.ts ./
COPY api/prisma ./prisma
COPY --chmod=755 docker/with-keys.sh /usr/local/bin/
USER node
ENTRYPOINT ["with-keys.sh"]
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM node AS web-build
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY web/ ./
RUN npm run build

FROM caddy:2-alpine AS web
LABEL org.opencontainers.image.title="Winky: the web app and the door to the servers" org.opencontainers.image.source="https://github.com/Zack-River/Winky_Chat_App" org.opencontainers.image.licenses="LicenseRef-All-Rights-Reserved"
COPY LICENSE /LICENSE
RUN apk upgrade --no-cache
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/dist /srv
HEALTHCHECK --interval=5s CMD ["wget", "-qO-", "http://127.0.0.1/api/health"]
