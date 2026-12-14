# syntax=docker/dockerfile:1

FROM node:26.13.0-alpine AS build
WORKDIR /app
RUN npm install --global pnpm@12.18.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .
RUN pnpm run postinstall && pnpm run build

FROM node:26.13.0-alpine
ARG VERSION=dev
LABEL org.opencontainers.image.title="Confetti" \
      org.opencontainers.image.source="https://github.com/ronaldlokers/confetti" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="$VERSION"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    NUXT_PUBLIC_VERSION=$VERSION
WORKDIR /app
COPY --from=build --chown=node:node /app/.output ./.output
COPY --from=build --chown=node:node /app/server/database/migrations/*.sql ./server/database/migrations/
COPY --from=build --chown=node:node /app/server/database/migrations/meta ./server/database/migrations/meta
USER node
EXPOSE 3000
HEALTHCHECK CMD wget -qO /dev/null "http://127.0.0.1:$PORT/api/health" || exit 1
CMD ["node", ".output/server/index.mjs"]
