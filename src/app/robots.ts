import type { MetadataRoute } from "next";
import { env } from "@/lib/env";
import { ROBOTS_DISALLOW } from "@/lib/sitemap";

// The same rules the new website's server writes (robotsTxt in src/lib/sitemap.ts).
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ROBOTS_DISALLOW }],
    sitemap: `${env.siteUrl}/sitemap.xml`,
  };
}
