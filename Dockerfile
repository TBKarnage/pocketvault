# Stage 1: Build Frontend (Vite + React + WASM assets)
FROM node:22-alpine AS client-builder
WORKDIR /app
COPY shared/ ./shared/
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2: Build Backend (Fastify + TypeScript + better-sqlite3)
FROM node:22-alpine AS server-builder
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY shared/ ./shared/
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci
COPY server/ ./
RUN npm run build

# Stage 3: Production Runtime
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=server-builder /app/server/package*.json ./
COPY --from=server-builder /app/server/node_modules ./node_modules
COPY --from=server-builder /app/server/dist ./dist
COPY --from=client-builder /app/client/dist ./public

# Create mount points and run as non-root user
RUN mkdir -p /roms /mods /saves /data \
    && chown -R node:node /app /mods /saves /data
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "dist/server/src/index.js"]
