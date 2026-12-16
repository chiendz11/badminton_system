FROM node:22-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@10.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json eslint.config.mjs ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile
ARG VITE_API_GATEWAY_URL=
ARG VITE_CLIENT_ID=
ENV VITE_API_GATEWAY_URL=$VITE_API_GATEWAY_URL VITE_CLIENT_ID=$VITE_CLIENT_ID
RUN pnpm --filter @badminton/frontend build
FROM nginxinc/nginx-unprivileged:1.28-alpine
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/templates/default.conf.template
ENV API_GATEWAY_URL=http://gateway:8081
ENV SOCIAL_URL=http://social:3004
ENV NOTIFICATION_URL=http://notification:3006
ENV OIDC_AUTHORITY=""
ENV OIDC_CLIENT_ID="badminton-web"
ENV DNS_RESOLVER="10.43.0.10 127.0.0.11"
ENV NGINX_ENVSUBST_FILTER=^(API_GATEWAY_URL|SOCIAL_URL|NOTIFICATION_URL|OIDC_AUTHORITY|OIDC_CLIENT_ID|DNS_RESOLVER)$
EXPOSE 8080
