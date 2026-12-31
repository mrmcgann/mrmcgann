# The Tyrebiter website (Angular, rendered on the server) on Cloud Run. It imports the shared rules in src/lib, so it's
# built from the repository's root:
#   docker build -f web/Dockerfile -t tyrebiter-web .
FROM node:24-slim AS build
WORKDIR /repo/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY src/lib /repo/src/lib
COPY src/content /repo/src/content
COPY web/ ./
RUN npx ng build

# the server bundle carries everything it needs: no node_modules at run time
FROM node:24-slim
WORKDIR /app
# the commit it's built from, which every page and every fault says (CI passes it)
ARG RELEASE=local
ENV NODE_ENV=production \
    PORT=8080 \
    RELEASE=$RELEASE
COPY --from=build /repo/web/dist/web ./dist/web
USER node
EXPOSE 8080
CMD ["node", "dist/web/server/server.mjs"]
