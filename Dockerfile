# Both stages use the same Debian release, so native addons built here load at
# runtime. Base images are pinned by digest; Dependabot keeps them current.

FROM node:24.22.3-trixie@sha256:770709aad57b8fdddbad76e76ce88139b9f8411eff7339bb0d923558498550b4 AS build
RUN apt-get update && apt-get install -y --no-install-recommends dumb-init
WORKDIR /usr/src/app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24.22.3-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4

LABEL org.opencontainers.image.source="https://github.com/digidem/comapeo-cloud" \
	org.opencontainers.image.description="Self-hosted cloud server for CoMapeo" \
	org.opencontainers.image.licenses="AGPL-3.0-or-later"

ENV NODE_ENV=production
ENV PORT=8080
ENV COMAPEO_CLOUD_DISTRIBUTION=docker

# The server doesn't need a package manager at runtime
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
	/usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
	/usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

COPY --from=build /usr/bin/dumb-init /usr/bin/dumb-init
WORKDIR /usr/src/app
# Code stays root-owned so the server can't modify itself; only data/ is
# writable. data/ is the default STORAGE_DIR and the documented volume path.
COPY --from=build /usr/src/app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
RUN mkdir data && chown node:node data

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
	CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthcheck').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["dumb-init", "node", "src/server.js"]
