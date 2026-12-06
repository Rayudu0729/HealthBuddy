# syntax=docker/dockerfile:1
# Bindu backend + built caregiver dashboard in one image (same origin: cookies, SSE and the call WebSocket just work).
# Build from the REPO ROOT:  docker build -f backend/deploy/Dockerfile -t bindu-backend .
# (Dockerfile.dockerignore next to this file keeps node_modules, firmware, .env etc. out of the context.)

ARG NODE_IMAGE=node:24-bookworm-slim

# ---- 1. dashboard (app/) -> /src/app/dist ----
FROM ${NODE_IMAGE} AS app
WORKDIR /src/app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/ ./
RUN npm run build

# ---- 2. backend TypeScript -> /src/backend/dist ----
FROM ${NODE_IMAGE} AS backend
WORKDIR /src/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

# ---- 3. runtime ----
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=3000 \
    APP_DIST=/app/public
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force && chown node:node /app
COPY --from=backend /src/backend/dist ./dist
COPY backend/migrations ./migrations
COPY --from=app /src/app/dist ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Apply pending SQL migrations, then start the API (which also serves the dashboard from APP_DIST).
CMD ["sh", "-c", "node dist/migrate.js && exec node dist/server.js"]
