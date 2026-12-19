# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit
COPY . .
RUN npm run build

# The runtime dependencies are pure JavaScript. Both targets use the same build.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS prod
WORKDIR /app
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-fund --no-audit && mkdir -m 700 /data

FROM node:24-bookworm-slim
LABEL org.opencontainers.image.title="FolioDock" \
      org.opencontainers.image.source="https://github.com/zamnzim/FolioDock" \
      org.opencontainers.image.licenses="GPL-3.0-only"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
WORKDIR /app
COPY --from=prod --chown=node:node /data /data
COPY --from=prod /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY notices ./notices
COPY package.json LICENSE ./
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=8s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server/main.ts"]
