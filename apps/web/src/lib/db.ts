import { Client, Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { getRuntimeBindings, isCloudflareWorkersRuntime } from './cf-env';

const LOCAL_ADMIN_FALLBACK =
  'postgresql://famsaving_admin:famsaving_dev_password@localhost:5439/famsaving';
const LOCAL_APP_FALLBACK =
  'postgresql://famsaving_app:famsaving_app_password@localhost:5439/famsaving';

const globalForPg = globalThis as unknown as {
  __famsavingAdminPool?: Pool;
  __famsavingAppPool?: Pool;
};

function needsSsl(connectionString: string): boolean {
  if (connectionString.includes('sslmode=disable')) return false;
  return (
    connectionString.includes('supabase.co') ||
    connectionString.includes('supabase.com') ||
    connectionString.includes('sslmode=require')
  );
}

function createPgClient(connectionString: string, isHyperdrive: boolean): Client {
  return new Client({
    connectionString,
    // Hyperdrive terminates TLS locally at the Cloudflare edge; direct Supabase needs TLS
    ssl: !isHyperdrive && needsSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
  });
}

async function resolveConnection(kind: 'admin' | 'app'): Promise<{
  connectionString: string;
  isHyperdrive: boolean;
  useSetLocalRole: boolean;
}> {
  const bindings = await getRuntimeBindings();

  if (bindings.HYPERDRIVE?.connectionString) {
    return {
      connectionString: bindings.HYPERDRIVE.connectionString,
      isHyperdrive: true,
      useSetLocalRole: kind === 'app',
    };
  }

  const adminUrl = bindings.ADMIN_DATABASE_URL ?? bindings.DATABASE_URL ?? LOCAL_ADMIN_FALLBACK;
  const appUrl = bindings.DATABASE_URL ?? LOCAL_APP_FALLBACK;

  // If connecting via a single Supabase/admin connection string, use SET LOCAL ROLE famsaving_app for RLS
  const sameUrl = !bindings.ADMIN_DATABASE_URL || adminUrl === appUrl;
  const isSupabaseUser = appUrl.includes('postgres.') || appUrl.includes('supabase.co') || appUrl.includes('supabase.com');

  if (kind === 'admin') {
    return { connectionString: adminUrl, isHyperdrive: false, useSetLocalRole: false };
  }
  return {
    connectionString: appUrl,
    isHyperdrive: false,
    useSetLocalRole: sameUrl || isSupabaseUser,
  };
}

function getNodePool(kind: 'admin' | 'app', connectionString: string): Pool {
  const ssl = needsSsl(connectionString) ? { rejectUnauthorized: false } : undefined;
  if (kind === 'admin') {
    if (!globalForPg.__famsavingAdminPool) {
      globalForPg.__famsavingAdminPool = new Pool({ connectionString, max: 10, ssl });
    }
    return globalForPg.__famsavingAdminPool;
  }
  if (!globalForPg.__famsavingAppPool) {
    globalForPg.__famsavingAppPool = new Pool({ connectionString, max: 20, ssl });
  }
  return globalForPg.__famsavingAppPool;
}

export interface DbQueryClient {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

/**
 * Admin query facade:
 * - On Cloudflare Workers: opens a fresh per-request Client (or Hyperdrive connection) and closes it in finally
 *   to satisfy Cloudflare Workers' strict single-request I/O lifecycle.
 * - On Node.js: reuses the persistent connection pool.
 */
export const adminPool: DbQueryClient = {
  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>> {
    const conn = await resolveConnection('admin');
    if (isCloudflareWorkersRuntime() || conn.isHyperdrive) {
      const client = createPgClient(conn.connectionString, conn.isHyperdrive);
      await client.connect();
      try {
        return await client.query<R>(text, values);
      } finally {
        await client.end().catch(() => undefined);
      }
    }
    const pool = getNodePool('admin', conn.connectionString);
    return pool.query<R>(text, values);
  },
};

export interface DbUserContext {
  profileId: string;
  groupId: string;
  isTreasurer: boolean;
}

/**
 * Executes a callback inside a PostgreSQL transaction under the non-superuser
 * `famsaving_app` role (NOBYPASSRLS) with `app.current_profile_id`, `app.current_group_id`,
 * and `app.is_treasurer` set locally so Row Level Security policies are strictly enforced.
 */
export async function withUserDb<T>(
  ctx: DbUserContext,
  fn: (client: PoolClient | Client) => Promise<T>,
): Promise<T> {
  const conn = await resolveConnection('app');

  if (isCloudflareWorkersRuntime() || conn.isHyperdrive) {
    const client = createPgClient(conn.connectionString, conn.isHyperdrive);
    await client.connect();
    try {
      await client.query('BEGIN');
      if (conn.useSetLocalRole) {
        await client.query('SET LOCAL ROLE famsaving_app');
      }
      await client.query(`SELECT set_config('app.current_profile_id', $1, true)`, [ctx.profileId]);
      await client.query(`SELECT set_config('app.current_group_id', $1, true)`, [ctx.groupId]);
      await client.query(`SELECT set_config('app.is_treasurer', $1, true)`, [String(ctx.isTreasurer)]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  const pool = getNodePool('app', conn.connectionString);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (conn.useSetLocalRole) {
      await client.query('SET LOCAL ROLE famsaving_app');
    }
    await client.query(`SELECT set_config('app.current_profile_id', $1, true)`, [ctx.profileId]);
    await client.query(`SELECT set_config('app.current_group_id', $1, true)`, [ctx.groupId]);
    await client.query(`SELECT set_config('app.is_treasurer', $1, true)`, [String(ctx.isTreasurer)]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Executes a callback inside an admin transaction (used for auth/session creation and signup).
 */
export async function withAdminDb<T>(fn: (client: PoolClient | Client) => Promise<T>): Promise<T> {
  const conn = await resolveConnection('admin');

  if (isCloudflareWorkersRuntime() || conn.isHyperdrive) {
    const client = createPgClient(conn.connectionString, conn.isHyperdrive);
    await client.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  const pool = getNodePool('admin', conn.connectionString);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
