# The game's online server as Dokci builds it (server/compose.yaml): the site's build of the game (`npm run build`,
# rooms over this server) served by the relay (relay.mjs), one small Node process. Built with the repo's root as its
# context; the root's .dockerignore lets in only what the build reads.
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY webpack.config.js index.html ./
COPY js js
COPY styles styles
# the installable app: its manifest, icons and the plugin that makes sw.js
COPY pwa pwa
COPY scripts/pwa-plugin.js scripts/
RUN npx webpack --mode production

FROM node:24-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev --no-audit --no-fund
COPY server/relay.mjs server/rooms.mjs server/site.mjs server/
COPY js/net/relayFrame.mjs js/net/chatRules.mjs js/net/
COPY --from=build /src/dist public
ENV PORT=8080 PUBLIC_DIR=/app/public NODE_ENV=production
USER node
EXPOSE 8080
CMD ["node", "server/relay.mjs"]
