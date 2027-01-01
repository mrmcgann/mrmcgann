# The Tyrebiter website (Angular, rendered on the server) on Cloud Run. It imports the shared rules in src/lib, so it's
# built from the repository's root:
#   docker build -f web/Dockerfile -t tyrebiter-web .
#
# Each image it's built on is the very one named here, by what's in it (Dependabot moves them along); each package is the one the lock
# file says, and none of them gets to run anything as it's installed; and once they're in, nothing can reach the internet while the
# website's put together (CLAUDE.md, "Security").
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /repo/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY src/lib /repo/src/lib
COPY src/content /repo/src/content
COPY web/ ./
RUN --network=none npx ng build

# the server bundle carries everything it needs: no node_modules at run time, and nothing else in there with it: no shell, no package
# manager, nothing to look round with (Google's "distroless"), and a user who owns none of it
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe
WORKDIR /app
# the commit it's built from, which every page and every fault says (CI passes it)
ARG RELEASE=local
ENV NODE_ENV=production \
    PORT=8080 \
    RELEASE=$RELEASE
COPY --from=build /repo/web/dist/web ./dist/web
EXPOSE 8080
CMD ["dist/web/server/server.mjs"]
