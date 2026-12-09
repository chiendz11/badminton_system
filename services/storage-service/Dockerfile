FROM node:22-alpine AS build

WORKDIR /app

RUN npm install -g pnpm@10.25.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./

COPY packages ./packages
COPY services/storage-service ./services/storage-service

RUN pnpm install --frozen-lockfile --filter @badminton/storage-service... --ignore-scripts

RUN pnpm --filter @badminton/auth-contracts --filter @badminton/observability build

RUN pnpm --filter @badminton/storage-service build

RUN pnpm --filter @badminton/storage-service deploy --legacy --prod --ignore-scripts /out


FROM node:22-alpine AS runtime

ENV NODE_ENV=production
ENV PORT=3007

WORKDIR /app

RUN apk add --no-cache dumb-init && rm -rf /usr/local/lib/node_modules /opt/yarn-* /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY --from=build --chown=node:node /out /app

USER node

EXPOSE 3007

HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3007)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]

CMD ["node", "dist/main.js"]
