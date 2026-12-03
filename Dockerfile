# agent-harness — 多阶段 Docker 镜像
#
# 目标：把 pnpm monorepo 构建为可独立部署的 ui 服务镜像。
# 运行时只需 access/server/dist（HTTP+SSE 服务）、backend/core/dist（被 server 依赖）、
# 以及生产依赖（MCP SDK / 可选 ioredis）。
#
# 构建（需联网拉取依赖）：
#   docker build -t agent-harness:local .
# 运行：
#   docker run -p 4173:4173 \
#     -e OPEN_API_KEY=sk-or-... \
#     -e REDIS_URL=redis://redis:6379 \
#     agent-harness:local
#
# 说明：
# - 基础镜像锁定 Node 22（与 engines: 22.x / render.yaml 一致）。
# - 使用 corepack 提供的 pnpm；锁文件漂移时降级为 --no-frozen-lockfile 自愈。
# - webapp（Vite+Svelte 5）在 `pnpm -r build` 阶段一并构建，server 会优先托管
#   frontend/webapp/dist（无 public 兜底目录）。
# - runtime 用 slim 镜像；此处采用“复制 builder 已构建产物”的稳妥策略，
#   保证 pnpm 的 workspace 软链（node_modules/@agent-harness/*）与 frontend/* / access/* / backend/*
#   相对布局一致、可被 Node 解析。若追求更小体积，可改用 `pnpm deploy`
#   （见下方注释的进阶方案）。
#
# ⚠️ 镜像源说明：
# - 默认 NODE_BASE 使用 Docker Hub 官方 node 镜像（node:22-bookworm-slim）。
# - 依赖安装走 npmmirror（registry.npmmirror.com），规避 npmjs.org 网络限制。
# - 网络受限（直连 Docker Hub 被拦截）时可切到 quay.io 镜像，但需注意：
#   quay.io/nodejs/node 同步滞后（:22-bookworm 仍停留在 v22.5.1，不满足下方
#   Node>=22.13 要求），且未提供 -slim 变体；仅在确认该源已同步到新版 Node 时使用：
#     docker build \
#       --build-arg NODE_BASE=quay.io/nodejs/node \
#       --build-arg NODE_TAG=22-bookworm \
#       -t agent-harness:local .

# ----------------------------- 构建参数 -----------------------------
# 默认走 Docker Hub 官方镜像（内容权威、体积更小：约 330MB vs 非 slim 的 1.6GB）。
ARG NODE_BASE=node

# ⚠️ pnpm@11.9.0 要求 Node>=22.13；基础镜像必须满足条件。
# 官方 node:22-bookworm-slim 当前为 v22.23.2（满足要求）；若切到 quay.io 源，
# 请先确认该 tag 的 Node 版本不低于 22.13，否则 pnpm 会因引擎检查失败。
ARG NODE_TAG=22-bookworm-slim

# ----------------------------- 构建阶段 -----------------------------
FROM ${NODE_BASE}:${NODE_TAG} AS build

# 依赖安装走国内可达的 npmmirror，规避 npmjs.org 网络限制（同时供 pnpm 自身安装）。
ENV npm_config_registry=https://registry.npmmirror.com

# 不使用 corepack：本环境经 npmmirror 拉取 pnpm 时 corepack 的签名校验会失败
# （Cannot find matching keyid）。改为直接用 npm 安装与根 package.json 的 packageManager 一致的 pnpm@11.9.0。
# 前提：基础镜像 Node>=22.13（见 NODE_TAG）。
RUN corepack disable 2>/dev/null || true \
 && npm remove -g pnpm 2>/dev/null || true \
 && npm install -g pnpm@11.9.0 \
 && pnpm --version

WORKDIR /app

# 先装依赖（利用层缓存）：仅拷贝清单文件，再 install。
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY backend/core/package.json backend/core/package.json
COPY access/server/package.json access/server/package.json
COPY backend/client/package.json backend/client/package.json
COPY frontend/webapp/package.json frontend/webapp/package.json
COPY frontend/cli/package.json frontend/cli/package.json
# 不再剥离根 package.json 的 packageManager 字段：基础镜像已满足 Node>=22.13，
# pnpm@11.9.0 与根 packageManager（pnpm@11.9.0）一致，corepack/版本错配问题不复存在。
# 依赖安装：严格锁文件校验（P1 供应链修复）。
# 此前为 `--frozen-lockfile || --no-frozen-lockfile`——锁文件漂移时静默降级为不校验，
# 供应链完整性保证形同虚设。现在漂移一律显式失败（构建期即暴露，而非运行期）；
# 确需临时绕过时请在构建命令显式传 --build-arg STRICT_LOCKFILE=0，留下操作痕迹。
ARG STRICT_LOCKFILE=1
RUN if [ "$STRICT_LOCKFILE" = "1" ]; then \
      pnpm install --frozen-lockfile; \
    else \
      echo "⚠️ STRICT_LOCKFILE=0：跳过锁文件校验（仅限本地试验，禁止用于生产镜像）" && pnpm install --no-frozen-lockfile; \
    fi

# 再拷源码并构建部署所需的包（server + 其依赖，以及 webapp + 其依赖，以及 cli）。
COPY . .
RUN pnpm --filter "@agent-harness/access/server..." --filter "@agent-harness/webapp..." --filter "@agent-harness/cli..." --filter "@agent-harness/rag-service..." --filter "./plugins/**" build

# 编译 OS 级沙箱原生 helper（Linux only）。
# 生产镜像必须产出 helper：用 HARNESS_NATIVE_STRICT=1 使「非 Linux / 缺编译器 / 缺库」一律失败，
# 杜绝「以为有强隔离、其实静默降级为弱隔离」的安全错配（曾为稳定性隐患）。
# 若确有理由不启用 OS 沙箱，应在构建期显式 HARNESS_NATIVE_STRICT=0 并以
# SANDBOX_BACKEND=local/container 覆盖默认隔离级别，而非依赖静默降级。
# 先 best-effort 装 C 工具链与可选依赖库（libseccomp/libcap）。
RUN (apt-get update && apt-get install -y --no-install-recommends \
      build-essential pkg-config libseccomp-dev libcap-dev && rm -rf /var/lib/apt/lists/*) 2>/dev/null || true
ARG HARNESS_NATIVE_STRICT=1
RUN HARNESS_NATIVE_STRICT=${HARNESS_NATIVE_STRICT} bash scripts/build-native.sh

# P2 瘦身 + 收窄泄露面：运行时层只保留编译产物（dist / native / package.json），
# 删掉 src 与 test —— 此前整目录 COPY 会把全部源码、测试与示例打进镜像。
# 说明：server 启动横幅的「src 比 dist 新」自检对 src 缺失已有 try/catch 容错。
RUN rm -rf \
      backend/core/src backend/core/test \
      backend/client/src backend/client/test \
      access/server/src access/server/test \
      frontend/webapp/src \
      frontend/cli/src \
      services/rag/src services/rag/test

# ----------------------------- 运行阶段 -----------------------------
FROM ${NODE_BASE}:${NODE_TAG} AS runtime
ENV NODE_ENV=production
ENV PORT=4173
ENV UI_HOST=0.0.0.0
WORKDIR /app

# 复制运行所需：node_modules（含 workspace 软链）与 packages 编译产物。
# 注意：backend 全量复制已包含原生 helper 产物 backend/core/native/sandbox-exec/build/sandbox-exec，
# 无需再单独 COPY（单独 COPY 在「未编译出 build 目录」时反而会导致构建失败）。
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/access ./access
COPY --from=build /app/backend ./backend
COPY --from=build /app/frontend ./frontend
# 内置插件（customer-service / medical-aesthetics-lead / memo）：server 启动时扫描
# /app/plugins/*/dist/index.js 自动启用；此前未复制导致三个内置插件在镜像中全部缺失。
COPY --from=build /app/plugins ./plugins
# RAG MCP 服务（@agent-harness/rag-service）：内置 MCP 默认清单引用 services/rag/dist/index.js，
# 必须随镜像带入，否则容器内 MODULE_NOT_FOUND 导致 rag 检索不可用。
COPY --from=build /app/services ./services
COPY --from=build /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=build /app/package.json ./package.json

# 运行期脚本：备份/运维任务由 server 以子进程调用（如 scripts/backup-db.cjs），
# 必须随镜像分发，否则运行时报 MODULE_NOT_FOUND。
COPY --from=build /app/scripts ./scripts

# 版本化迁移 SQL：AH_MIGRATE_AUTO=on 时 server 启动会调 scripts/db-migrate.cjs，
# 该脚本从 ./migrations 读取 .sql —— 此前未拷贝导致容器内迁移静默空转（目录被脚本自动创建为空）。
COPY --from=build /app/migrations ./migrations

# 运行期共享库：若 helper 以 libseccomp/libcap 编译，则运行需对应 .so（best-effort，失败不阻断）。
RUN (apt-get update && apt-get install -y --no-install-recommends libseccomp2 libcap2 && rm -rf /var/lib/apt/lists/*) 2>/dev/null || true

# 以非 root 运行，并施加 OS 级容器安全硬化。
# 预建数据/备份目录并授予 ah 属主：命名卷首次挂载时会以镜像中该路径的权限初始化；
# 若不预建（默认属主 root），非 root 的 ah 写入 /app/data 会 EACCES，
# 导致记忆 / telemetry / 审计日志等持久化全部静默失效。
RUN groupadd -r ah && useradd -r -g ah -d /app -s /usr/sbin/nologin ah \
 && mkdir -p /app/data /var/lib/agent-harness/backups /var/log/agent-harness \
 && chown -R ah:ah /app /var/lib/agent-harness /var/log/agent-harness
USER ah:ah

# 容器安全加固（P0.3）：只读根文件系统 + 丢弃全部能力 + 禁止提权。
# 运行期仅允许写入 /tmp（Node 临时文件）与挂载的数据卷（/app/data）。
# 通过 --tmpdir 将 Node 临时目录映射到可写层，避免 /tmp 只读导致的问题。
# 多副本持久化数据通过 volumes 挂载 RWX 卷，不在此处开放可写 rootfs。
# docker run 额外建议追加 --security-opt no-new-privileges --cap-drop ALL。
# 注：若业务功能依赖写入 /app（如插件本地缓存），需将对应路径单独挂载为可写卷。

EXPOSE 4173
# P1 修复接线：健康检查从 /api/state 切到 /health/ready —— 后者真实探测 DB（SELECT 1）、
# Redis（PING，未配置则跳过）与内存水位；/api/state 不探测任何依赖，Redis 宕机时仍 200。
# start_period 放宽到 30s，为启动期自动迁移（AH_MIGRATE_AUTO=on）留出时间。
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4173)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "access/server/dist/server.js"]
