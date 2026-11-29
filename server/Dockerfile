# SplitIter server and website. Build context: server/
FROM oven/bun:1.3.14-slim

WORKDIR /app
ENV NODE_ENV=production \
    TZ=Europe/Amsterdam \
    DATA_DIR=/data \
    PORT=8787

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src
COPY static ./static

RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 8787

HEALTHCHECK --interval=60s --timeout=5s --start-period=10s \
  CMD bun -e "fetch('http://localhost:8787/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "src/main.ts"]
