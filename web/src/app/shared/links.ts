/** Splits a site link like "/auctions?cat=cars&sort=ending" into what routerLink and queryParams take. */
export function routeOf(href: string): { path: string; query: Record<string, string> | null; fragment?: string } {
  const [beforeHash, fragment] = href.split('#');
  const [path, qs] = beforeHash.split('?');
  const query = qs ? Object.fromEntries(new URLSearchParams(qs).entries()) : null;
  return { path: path || '/', query, ...(fragment ? { fragment } : {}) };
}

export const count = (n: number | null | undefined) => Number(n || 0).toLocaleString('en-AU');
