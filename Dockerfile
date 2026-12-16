FROM node:26-bookworm-slim AS frontend-build

RUN npm install -g pnpm@12.6.0
WORKDIR /app/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
RUN pnpm build

FROM oven/bun:1.4.5-slim AS runtime

WORKDIR /app/backend
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/callme.sqlite

COPY backend/package.json backend/bun.lock ./
RUN bun install --frozen-lockfile --production

COPY backend/src ./src
COPY --from=frontend-build /app/frontend/dist /app/frontend/dist

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p /data \
    && chown -R bun:bun /data
USER bun

EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["bun", "run", "src/index.ts"]
