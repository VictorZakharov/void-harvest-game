# The game as Dokci builds it (server/compose.yaml): the production build of the game served by server/site.mjs, one
# small Node process with no dependencies. Built with the repo's root as its context; the root's .dockerignore lets in
# only what the build reads.
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY webpack.config.js index.html ./
COPY js js
COPY styles styles
RUN npx webpack --mode production

FROM node:24-alpine
WORKDIR /app
COPY server/site.mjs server/
COPY --from=build /src/dist public
ENV PORT=8080 PUBLIC_DIR=/app/public NODE_ENV=production
USER node
EXPOSE 8080
CMD ["node", "server/site.mjs"]
