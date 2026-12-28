# Both stages use the same Debian release, so native addons built here load at
# runtime. Base images are pinned by digest; Dependabot keeps them current.

FROM node:24.24.0-trixie@sha256:d1ad65ef0c4244223de9fb5fb5752cf756231585484fd1de67e1d66e156ca4c5 AS build
RUN apt-get update && apt-get install -y --no-install-recommends dumb-init
WORKDIR /usr/src/app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6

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
