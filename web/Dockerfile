# syntax=docker/dockerfile:1
# Codex Harness 网页版镜像：一个容器 = Node 服务端（同源托管前端 + /api/hub/* + /api/project-hub/*）。
# 构建上下文 = 仓库根目录（复用仓库 src/ 与 electron/ 的共享规则/ops；构建阶段需要它们，运行阶段不需要）。
#
#   docker build -f web/Dockerfile -t codex-harness-web .
#   docker run -d -p 8790:8790 -v codex-harness-web-data:/data codex-harness-web

FROM node:22-alpine AS build
WORKDIR /repo
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --no-audit --no-fund
COPY web ./web
COPY src ./src
COPY electron ./electron
COPY scripts/hub-recover.mjs ./scripts/hub-recover.mjs
RUN cd web && npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    PORT=8790 \
    HOST=0.0.0.0 \
    CODEX_HARNESS_HUB_DIR=/data/hub \
    WEB_PUBLIC_DIR=/app/dist
WORKDIR /app
COPY --from=build /repo/web/server-dist ./server-dist
COPY --from=build /repo/web/dist ./dist
# 离线恢复工具（忘记管理员密码时：docker compose exec web node scripts/hub-recover.mjs reset-password --username <名>）
COPY --from=build /repo/scripts/hub-recover.mjs ./scripts/hub-recover.mjs
COPY --from=build /repo/src/lib/hub-auth.mjs ./src/lib/hub-auth.mjs
RUN mkdir -p /data/hub && chown -R node:node /data
USER node
EXPOSE 8790
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8790/api/web/health >/dev/null 2>&1 || exit 1
CMD ["node", "server-dist/server.mjs"]
