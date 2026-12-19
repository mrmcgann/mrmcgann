import { facetsCached, getStoreNamesCached } from "@/lib/cache";
import { filtersFromParams } from "@/lib/search";

// Live counts for the search bar and the homepage search ("Show 1,284 vehicles"), and with no filters the stores on show
// by name (migration 66: the search bar suggests them). Edge-cached for 30 seconds per query.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const facets = await facetsCached(filtersFromParams(params));
  const body = params.toString() === "" && facets ? { ...facets, stores: await getStoreNamesCached() } : facets;
  return Response.json(body, {
    headers: { "Cache-Control": "public, max-age=0, s-maxage=30, stale-while-revalidate=120", "CDN-Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" },
  });
}
