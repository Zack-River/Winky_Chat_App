# Development image. The code is mounted, so edits show at once.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /data/files && chown node:node /data/files
USER node
WORKDIR /app
