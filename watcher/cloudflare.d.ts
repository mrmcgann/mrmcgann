// The little of Cloudflare's own that worker.ts uses (their whole set of types is a package of its own).
declare module 'cloudflare:workers' {
  export class DurableObject<Env = unknown> {
    constructor(ctx: unknown, env: Env);
    protected ctx: { storage: { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void> } };
    protected env: Env;
  }
}
