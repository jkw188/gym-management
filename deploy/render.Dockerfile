FROM node:24.13.0-bookworm-slim AS node-base
RUN npm install --global npm@11.11.1

FROM node-base AS web-build
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN VITE_API_BASE_URL=/api npm run build

FROM node-base AS backend-build
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN MONGOMS_DISABLE_POSTINSTALL=1 npm ci --no-audit --no-fund
COPY backend/ ./
RUN npm run typecheck && npm run build

FROM node-base AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    DEPLOYMENT_ENV=uat \
    PORT=10000 \
    UAT_DATA_CLASSIFICATION=DEMO_ONLY \
    TRUST_PROXY_HOPS=1 \
    WEB_DIST_DIR=/app/web \
    PICKUP_LOCATION="DEMO ONLY - Quay nhan hang"
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=backend-build /app/dist ./dist
COPY --from=web-build /web/dist ./web
COPY backend/scripts/admin.cjs backend/scripts/uat.cjs backend/scripts/uat-demo.cjs backend/scripts/uat-fill.cjs backend/scripts/seed-chatbot-knowledge.cjs ./scripts/
COPY backend/scripts/data/us69-knowledge.json backend/scripts/data/us69-knowledge-expansion.json ./scripts/data/
COPY deploy/render-start.sh ./scripts/
USER node
EXPOSE 10000
CMD ["sh", "./scripts/render-start.sh"]
