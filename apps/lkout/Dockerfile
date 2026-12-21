# Кабинет проектировщика (LKOUT). Контекст сборки — КОРЕНЬ репозитория:
# нужны общие пакеты packages/core и packages/selection.
#   docker build -f apps/lkout/Dockerfile -t veza-lkout .
ARG NODE_IMAGE=node:22-bookworm-slim

# ---- сборка интерфейса ----
FROM ${NODE_IMAGE} AS build
WORKDIR /repo/apps/lkout
COPY apps/lkout/package.json apps/lkout/package-lock.json ./
RUN npm ci
COPY packages /repo/packages
COPY apps/lkout ./
# Снимок каталога подбора в git не хранится (packages/selection/data) —
# его собирают из исходников каталога LKIN. Они нужны только на этом этапе.
COPY apps/lkin/catalog /repo/apps/lkin/catalog
RUN mkdir -p ../../packages/selection/data \
 && npx tsx ../../packages/selection/scripts/build-snapshot.ts \
 && npm run build

# ---- рабочий образ ----
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    LKOUT_TEST_PROFILES=0 \
    PORT=3000 \
    LK_HOST=0.0.0.0 \
    LK_DATA_DIR=/data
WORKDIR /repo/apps/lkout
# Сервер запускается через tsx из исходников, поэтому зависимости остаются целиком.
COPY --from=build /repo/apps/lkout/node_modules ./node_modules
COPY --from=build /repo/apps/lkout/dist ./dist
COPY --from=build /repo/apps/lkout/package.json ./
COPY --from=build /repo/apps/lkout/tsconfig.json ./
COPY --from=build /repo/apps/lkout/server ./server
COPY --from=build /repo/apps/lkout/src ./src
COPY --from=build /repo/packages /repo/packages
# Папка данных — отдельный том; владелец — непривилегированный пользователь node.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["npm", "start"]
