FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache openssl && npm install -g pnpm@10.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json eslint.config.mjs ./
COPY packages ./packages
COPY services/commerce-service ./services/commerce-service
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @badminton/commerce-service prisma:generate
RUN pnpm --filter @badminton/commerce-service build
RUN pnpm --filter @badminton/commerce-service deploy --legacy --prod /out
RUN cp -r services/commerce-service/dist services/commerce-service/generated /out/

FROM build AS migrate
WORKDIR /app/services/commerce-service
CMD ["pnpm", "prisma:migrate:deploy"]

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN apk add --no-cache openssl dumb-init && rm -rf /usr/local/lib/node_modules /opt/yarn-* /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=build /out /app
USER node
EXPOSE 3003
CMD ["dumb-init", "node", "dist/main.js"]
