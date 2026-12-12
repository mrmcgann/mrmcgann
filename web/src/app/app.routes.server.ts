import { RenderMode, ServerRoute } from '@angular/ssr';

// Every page is rendered on the server for each request (the listings change all the time), then cached at the edge by
// Fastly for a few seconds (the Cache-Control the server sets, src/server.ts).
export const serverRoutes: ServerRoute[] = [
  { path: '**', renderMode: RenderMode.Server },
];
