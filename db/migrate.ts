import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';

const ADMIN_DATABASE_URL =
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://famsaving_admin:famsaving_dev_password@localhost:5439/famsaving';

async function main() {
  const reset = process.argv.includes('--reset');
  const client = new Client({ connectionString: ADMIN_DATABASE_URL });
  await client.connect();

  try {
    if (reset) {
      console.log('Resetting public schema...');
      await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    }

    const migrationPath = path.resolve(process.cwd(), 'db/migrations/001_init.sql');
    const sql = fs.readFileSync(migrationPath, 'utf8');
    console.log('Applying 001_init.sql...');
    await client.query(sql);
    console.log('Migration complete.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
