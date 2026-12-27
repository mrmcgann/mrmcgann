# Tyrebiter website (Angular)

The website, rendered on the server, the way the reference site builds its own (`docs/rebuild-plan.md`). It reads the same
API as the apps and imports the shared rules from `../src/lib` (`@/lib/...`).

- `npm ci`, then `npx ng build` and `API_ORIGIN=http://localhost:5080 node dist/web/server/server.mjs`
  (`API_PROXY` passes `/api` through for a local run; in production Fastly sends `/api` to the API).
- `npx ng test --watch=false`.
- Image: `docker build -f web/Dockerfile .` from the repository's root.
