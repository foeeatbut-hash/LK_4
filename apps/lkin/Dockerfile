# Рабочее место сотрудников ВЕЗА (LKIN). Контекст сборки — корень репозитория:
#   docker build -f apps/lkin/Dockerfile -t veza-lkin .
ARG NODE_IMAGE=node:22-bookworm-slim

# ---- сборка ----
FROM ${NODE_IMAGE} AS build
WORKDIR /repo/apps/lkin
COPY apps/lkin/package.json apps/lkin/package-lock.json ./
COPY apps/lkin/vendor ./vendor
COPY apps/lkin/prisma-clients ./prisma-clients
RUN npm ci --ignore-scripts && npm rebuild better-sqlite3
# Общие пакеты собираются из исходников вместе с LKIN (tsconfig: @veza/core, @veza/selection)
COPY packages /repo/packages
COPY apps/lkin ./
# Сборка: каталоги, prisma generate, интерфейс, dist/server.cjs
RUN npm run build
# Для запуска нужны только рабочие зависимости.
RUN npm prune --omit=dev

# ---- рабочий образ ----
FROM ${NODE_IMAGE}
# За обратным прокси в другом контейнере задайте при запуске FLUX_TRUST_PROXY
# (адрес или подсеть прокси) и FLUX_COOKIE_SECURE=1, иначе вход через cookie
# откажет, а предел попыток входа станет общим на всех (S9, см. .env.example)
ENV NODE_ENV=production \
    LKIN_TEST_PROFILES=0 \
    PORT=3100 \
    FLUX_LISTEN_HOST=0.0.0.0 \
    LKIN_DATA_DIR=/data
WORKDIR /repo/apps/lkin
COPY --from=build /repo/apps/lkin ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["npm", "start"]
