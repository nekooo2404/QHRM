# syntax=docker/dockerfile:1.7
# Multi-stage Non-Root Production Dockerfile for @qhrm/api (NestJS + PostgreSQL RLS + BullMQ + LibreOffice/Poppler)

FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci

COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

RUN npm run build --workspace=@qhrm/shared \
  && npm run build --workspace=@qhrm/api \
  && npm prune --omit=dev

FROM node:22-bookworm-slim AS runner
WORKDIR /app

# Install LibreOffice headless + Poppler (pdftoppm) for copy-protected .docx/.pdf -> watermarked PNG rendering,
# Tesseract OCR (vie+eng) + ZBar (zbarimg) for 100% offline Decree-13 Vietnam CCCD QR & Birth Certificate OCR,
# and curl for container HEALTHCHECK
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    fonts-dejavu-core \
    libreoffice-writer-nogui \
    poppler-utils \
    tesseract-ocr \
    tesseract-ocr-vie \
    zbar-tools \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4100 \
    LIBREOFFICE_BIN=soffice \
    PDFTOPPM_BIN=pdftoppm \
    TESSERACT_BIN=tesseract \
    ZBARIMG_BIN=zbarimg \
    HOME=/tmp

RUN groupadd --system --gid 1001 qhrm \
  && useradd --system --uid 1001 --gid qhrm --home-dir /tmp --shell /sbin/nologin qhrm

COPY --from=builder --chown=qhrm:qhrm /app/package.json ./package.json
COPY --from=builder --chown=qhrm:qhrm /app/node_modules ./node_modules
COPY --from=builder --chown=qhrm:qhrm /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=qhrm:qhrm /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=qhrm:qhrm /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder --chown=qhrm:qhrm /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=qhrm:qhrm /app/apps/api/drizzle ./apps/api/drizzle
COPY --from=builder --chown=qhrm:qhrm /app/apps/api/assets ./apps/api/assets

USER qhrm

EXPOSE 4100

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4100/healthz || exit 1

CMD ["node", "apps/api/dist/main.js"]
