/**
 * Runtime environment helper that works cleanly in both Cloudflare Workers
 * (reading bindings & secrets from `cloudflare:workers` `env`) and Node.js (`process.env`).
 */
export interface R2ObjectLike {
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
}

export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectLike | null>;
}

export interface HyperdriveLike {
  connectionString: string;
}

export interface RuntimeBindings {
  HYPERDRIVE?: HyperdriveLike;
  RECEIPTS_BUCKET?: R2BucketLike;
  DATABASE_URL?: string;
  ADMIN_DATABASE_URL?: string;
  RECEIPT_SIGNING_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  FAMSAVING_TODAY?: string;
}

export function isCloudflareWorkersRuntime(): boolean {
  const g = globalThis as Record<string, unknown>;
  return (
    typeof g.WebSocketPair !== 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers')
  );
}

let cachedSigningSecret: string | undefined;

export function getCachedSigningSecret(): string | undefined {
  return cachedSigningSecret;
}

export async function getRuntimeBindings(): Promise<RuntimeBindings> {
  if (isCloudflareWorkersRuntime()) {
    try {
      const modName = 'cloudflare:workers';
      const mod = (await import(/* webpackIgnore: true */ modName)) as { env?: RuntimeBindings };
      if (mod?.env) {
        if (typeof mod.env.RECEIPT_SIGNING_SECRET === 'string' && mod.env.RECEIPT_SIGNING_SECRET.length > 0) {
          cachedSigningSecret = mod.env.RECEIPT_SIGNING_SECRET;
        }
        return mod.env;
      }
    } catch {
      // Fallback to process.env
    }
  }
  return {
    DATABASE_URL: process.env.DATABASE_URL,
    ADMIN_DATABASE_URL: process.env.ADMIN_DATABASE_URL,
    RECEIPT_SIGNING_SECRET: process.env.RECEIPT_SIGNING_SECRET,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    FAMSAVING_TODAY: process.env.FAMSAVING_TODAY,
  };
}

export async function getEnvVar(key: keyof RuntimeBindings): Promise<string | undefined> {
  const bindings = await getRuntimeBindings();
  const val = bindings[key];
  if (typeof val === 'string' && val.length > 0) return val;
  const procVal = process.env[key];
  return procVal && procVal.length > 0 ? procVal : undefined;
}
