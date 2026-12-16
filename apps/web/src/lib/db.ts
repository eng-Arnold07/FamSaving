import { Pool, type PoolClient } from 'pg';

const ADMIN_DATABASE_URL =
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://famsaving_admin:famsaving_dev_password@localhost:5439/famsaving';

const APP_DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://famsaving_app:famsaving_app_password@localhost:5439/famsaving';

const globalForPg = globalThis as unknown as {
  __famsavingAdminPool?: Pool;
  __famsavingAppPool?: Pool;
};

export const adminPool: Pool =
  globalForPg.__famsavingAdminPool ??
  new Pool({
    connectionString: ADMIN_DATABASE_URL,
    max: 10,
  });

export const appPool: Pool =
  globalForPg.__famsavingAppPool ??
  new Pool({
    connectionString: APP_DATABASE_URL,
    max: 20,
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPg.__famsavingAdminPool = adminPool;
  globalForPg.__famsavingAppPool = appPool;
}

export interface DbUserContext {
  profileId: string;
  groupId: string;
  isTreasurer: boolean;
}

/**
 * Executes a callback inside a PostgreSQL transaction using the non-superuser `famsaving_app`
 * role with `app.current_profile_id`, `app.current_group_id`, and `app.is_treasurer` set locally
 * so Row Level Security policies are strictly enforced on every query.
 */
export async function withUserDb<T>(
  ctx: DbUserContext,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_profile_id', $1, true)`, [ctx.profileId]);
    await client.query(`SELECT set_config('app.current_group_id', $1, true)`, [ctx.groupId]);
    await client.query(`SELECT set_config('app.is_treasurer', $1, true)`, [String(ctx.isTreasurer)]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Executes a callback inside an admin transaction (used for auth/session lookup and
 * system-wide engine calculations that only return authorized projections).
 */
export async function withAdminDb<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await adminPool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
