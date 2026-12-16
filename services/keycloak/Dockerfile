FROM maven:3.9.9-eclipse-temurin-21-alpine AS theme-builder

RUN apk add --no-cache nodejs npm \
  && npm install -g pnpm@10.25.0

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/keycloak-theme ./apps/keycloak-theme

RUN pnpm install --frozen-lockfile --filter @badminton/keycloak-theme... \
  && pnpm --filter @badminton/keycloak-theme build \
  && pnpm --filter @badminton/keycloak-theme exec keycloakify build \
  && mkdir -p /out \
  && cp apps/keycloak-theme/dist_keycloak/keycloak-theme-for-kc-all-other-versions.jar /out/badminton-theme.jar

FROM quay.io/keycloak/keycloak:26.1.4 AS kc-builder

ENV KC_DB=postgres
ENV KC_HEALTH_ENABLED=true
ENV KC_METRICS_ENABLED=true

COPY --from=theme-builder /out/badminton-theme.jar /opt/keycloak/providers/badminton-theme.jar
WORKDIR /opt/keycloak
RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.1.4
COPY --from=kc-builder /opt/keycloak/ /opt/keycloak/
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
