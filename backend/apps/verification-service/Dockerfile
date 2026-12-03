# verification-service image (plan arch-microservices section 5, NFR-038). Build context: backend/ (see compose.yml).
#   docker build -f apps/verification-service/Dockerfile -t juthoor-verification-service .                 production image (default target)
#   docker build -f apps/verification-service/Dockerfile --target runtime-dev ...           development image (compose.dev.yml only)
# The production image is built with `npm run build:prod`, so apps/*/src/dev (dev participant, seed) does not exist in
# it (ADR-0010). Base image pinned by digest (glibc "slim" for sharp and the Kafka client).
FROM node:24-trixie-slim@sha256:83079001d4ca6bf276035aa1c7b819b9542fc87a858a4fdc52ccc014bbf92143 AS build
# Toolchain for the Kafka client's native build from source (plan section 12, T5): gcc/g++, make, python3 and
# the openssl, zlib and zstd headers. Nothing from this stage except node_modules and dist reaches the runtime image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ libssl-dev zlib1g-dev libzstd-dev \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# .npmrc sets ignore-scripts=true: no dependency install script runs.
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY scripts ./scripts
# Compiles librdkafka against the system OpenSSL (checks that ssl and sasl_scram are available).
RUN npm run build:native
COPY tsconfig.json tsconfig.build.json ./
COPY apps ./apps
COPY libs ./libs

# Production build: apps/*/src/dev is deleted from dist (ADR-0010); dev dependencies are pruned afterwards.
FROM build AS dist-prod
RUN npm run build:prod && npm prune --omit=dev
# Keep only what the Kafka binding loads at run time: build/Release/*.node and build/deps/librdkafka{,++}.so*
# (drops the librdkafka sources, static libraries, object files and headers: about 290 MB).
ENV KP=node_modules/@confluentinc/kafka-javascript
RUN rm -rf $KP/deps $KP/src $KP/cpplint.py \
 && find $KP/build -mindepth 1 -maxdepth 1 ! -name Release ! -name deps -exec rm -rf {} + \
 && find $KP/build/Release -mindepth 1 -maxdepth 1 ! -name '*.node' -exec rm -rf {} + \
 && find $KP/build/deps -mindepth 1 -maxdepth 1 ! -name 'librdkafka.so*' ! -name 'librdkafka++.so*' -exec rm -rf {} +

# Development build (compose.dev.yml): keeps the dev participant and the seed. Never deploy this target.
FROM build AS dist-dev
RUN npm run build && npm prune --omit=dev
# Keep only what the Kafka binding loads at run time: build/Release/*.node and build/deps/librdkafka{,++}.so*
# (drops the librdkafka sources, static libraries, object files and headers: about 290 MB).
ENV KP=node_modules/@confluentinc/kafka-javascript
RUN rm -rf $KP/deps $KP/src $KP/cpplint.py \
 && find $KP/build -mindepth 1 -maxdepth 1 ! -name Release ! -name deps -exec rm -rf {} + \
 && find $KP/build/Release -mindepth 1 -maxdepth 1 ! -name '*.node' -exec rm -rf {} + \
 && find $KP/build/deps -mindepth 1 -maxdepth 1 ! -name 'librdkafka.so*' ! -name 'librdkafka++.so*' -exec rm -rf {} +

# Runtime: distroless Node 24 on Debian 13 (no shell, no package manager, no npm; it ships libssl3, zlib, libzstd and
# libstdc++, which the Kafka binding and sharp need). Pinned by digest. Compared with node:24-slim it removes the
# unfixed Debian findings (plan section 5.5). The build stage above is the full Debian 13 image.
FROM gcr.io/distroless/nodejs24-debian13@sha256:00828b4b52a98d4846f5b32f2bc855613e6f6f258f3040120503519ad28d654c AS runtime-base
WORKDIR /app
ENV NODE_ENV=production HOME=/tmp SERVICE_NAME=verification-service HEALTH_PORT=3002 HEALTH_PATH=/health
COPY docker/healthcheck.mjs ./docker/healthcheck.mjs
# Fixed non-root uid/gid; the certificate script (scripts/dev-certs.sh, APP_UID) hands the key files to this uid.
USER 10001:10001
EXPOSE 3002
# Exec form only (there is no shell); the script verifies the service's own certificate.
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 CMD ["/nodejs/bin/node", "docker/healthcheck.mjs"]
# The distroless image's ENTRYPOINT is already node.
CMD ["dist/apps/verification-service/src/main.js"]

FROM runtime-base AS runtime-dev
COPY --chown=0:0 --from=dist-dev /app/package.json ./package.json
COPY --chown=0:0 --from=dist-dev /app/node_modules ./node_modules
COPY --chown=0:0 --from=dist-dev /app/dist ./dist

# Default target: the production image.
FROM runtime-base AS runtime
COPY --chown=0:0 --from=dist-prod /app/package.json ./package.json
COPY --chown=0:0 --from=dist-prod /app/node_modules ./node_modules
COPY --chown=0:0 --from=dist-prod /app/dist ./dist
