import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';

const ADMIN_URL =
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://famsaving_admin:famsaving_dev_password@localhost:5439/famsaving';
const APP_URL =
  process.env.DATABASE_URL ??
  'postgresql://famsaving_app:famsaving_app_password@localhost:5439/famsaving';

async function withUserContext<T>(
  ctx: { profileId: string; groupId: string; isTreasurer: boolean },
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString: APP_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_profile_id', $1, true)`, [ctx.profileId]);
    await client.query(`SELECT set_config('app.current_group_id', $1, true)`, [ctx.groupId]);
    await client.query(`SELECT set_config('app.is_treasurer', $1, true)`, [String(ctx.isTreasurer)]);
    const res = await fn(client);
    await client.query('COMMIT');
    return res;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

describe('PostgreSQL RLS, Separation of Duties & Acceptance Checks', () => {
  let admin: Client;
  let groupId: string;
  let fy2027Id: string;
  let arnoldProfileId: string;
  let kerenProfileId: string;
  let joanProfileId: string;
  let samProfileId: string;
  let arnoldMem2027: string;
  let joanMem2027: string;
  let samMem2027: string;

  beforeAll(async () => {
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();

    const grp = await admin.query(`SELECT id FROM groups LIMIT 1`);
    groupId = grp.rows[0].id;
    const fy = await admin.query(`SELECT id FROM fiscal_years WHERE year = 2027 LIMIT 1`);
    fy2027Id = fy.rows[0].id;

    const profs = await admin.query(`SELECT id, full_name FROM profiles`);
    const byName = new Map(profs.rows.map((r) => [r.full_name, r.id as string]));
    arnoldProfileId = byName.get('Arnold')!;
    kerenProfileId = byName.get('Keren')!;
    joanProfileId = byName.get('Joan')!;
    samProfileId = byName.get('Sam')!;

    const mems = await admin.query(
      `SELECT id, profile_id FROM memberships WHERE fiscal_year_id = $1`,
      [fy2027Id],
    );
    const memByProf = new Map(mems.rows.map((r) => [r.profile_id as string, r.id as string]));
    arnoldMem2027 = memByProf.get(arnoldProfileId)!;
    joanMem2027 = memByProf.get(joanProfileId)!;
    samMem2027 = memByProf.get(samProfileId)!;
  });

  afterAll(async () => {
    await admin.end();
  });

  it('enforces RLS: a member sees only their own memberships, loans, and ledger entries (plus group totals)', async () => {
    await withUserContext({ profileId: joanProfileId, groupId, isTreasurer: false }, async (c) => {
      const mems = await c.query(`SELECT profile_id FROM memberships WHERE fiscal_year_id = $1`, [fy2027Id]);
      expect(mems.rows).toHaveLength(1);
      expect(mems.rows[0].profile_id).toBe(joanProfileId);

      const profiles = await c.query(`SELECT id FROM profiles`);
      expect(profiles.rows).toHaveLength(1);
      expect(profiles.rows[0].id).toBe(joanProfileId);

      // Group totals helper works safely without exposing other members' individual rows
      const totals = await c.query(`SELECT * FROM get_group_totals($1)`, [fy2027Id]);
      expect(Number(totals.rows[0].total_savings)).toBeGreaterThan(1_000_000);
      expect(Number(totals.rows[0].active_member_count)).toBe(10);
    });
  });

  it('shows a deposit submitted by Joan for Sam in both their deposit lists and credits only Sam', async () => {
    const joanDeps = await withUserContext({ profileId: joanProfileId, groupId, isTreasurer: false }, async (c) => {
      const r = await c.query(
        `SELECT d.id, d.submitted_by, dl.beneficiary_membership_id
         FROM deposits d
         JOIN deposit_lines dl ON dl.deposit_id = d.id
         WHERE d.fiscal_year_id = $1 AND dl.beneficiary_membership_id = $2`,
        [fy2027Id, samMem2027],
      );
      return r.rows;
    });
    expect(joanDeps.length).toBeGreaterThanOrEqual(1);
    expect(joanDeps[0].submitted_by).toBe(joanProfileId);

    const samDeps = await withUserContext({ profileId: samProfileId, groupId, isTreasurer: false }, async (c) => {
      const r = await c.query(
        `SELECT d.id, d.submitted_by, dl.beneficiary_membership_id
         FROM deposits d
         JOIN deposit_lines dl ON dl.deposit_id = d.id
         WHERE d.fiscal_year_id = $1 AND d.id = $2`,
        [fy2027Id, joanDeps[0].id],
      );
      return r.rows;
    });
    expect(samDeps).toHaveLength(1);

    // Ledger entry credited only Sam, not Joan
    const ledger = await admin.query(
      `SELECT membership_id FROM ledger_entries WHERE source_id = $1 AND type = 'saving'`,
      [joanDeps[0].id],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0].membership_id).toBe(samMem2027);
  });

  it('blocks a treasurer from verifying their own deposit at the database level', async () => {
    // Create a pending deposit submitted by Arnold (who is a treasurer)
    const depId = await withUserContext({ profileId: arnoldProfileId, groupId, isTreasurer: true }, async (c) => {
      const dep = await c.query(
        `INSERT INTO deposits (group_id, fiscal_year_id, submitted_by, total_amount, paid_on, receipt_path, status, created_by)
         VALUES ($1, $2, $3, 200000, '2027-03-15', '2027/test-sod.svg', 'pending', $3) RETURNING id`,
        [groupId, fy2027Id, arnoldProfileId],
      );
      await c.query(
        `INSERT INTO deposit_lines (group_id, deposit_id, beneficiary_membership_id, type, amount, for_month, created_by)
         VALUES ($1, $2, $3, 'saving', 200000, 3, $4)`,
        [groupId, dep.rows[0].id, arnoldMem2027, arnoldProfileId],
      );
      return dep.rows[0].id as string;
    });

    try {
      await expect(
        withUserContext({ profileId: arnoldProfileId, groupId, isTreasurer: true }, async (c) => {
          await c.query(
            `UPDATE deposits SET status = 'verified', reviewed_by = $1, reviewed_at = now() WHERE id = $2`,
            [arnoldProfileId, depId],
          );
        }),
      ).rejects.toThrow(/Separation of duties/);
    } finally {
      await admin.query(`DELETE FROM deposits WHERE id = $1`, [depId]);
    }
  });

  it('blocks a treasurer from approving their own loan request at the database level', async () => {
    const reqId = await withUserContext({ profileId: arnoldProfileId, groupId, isTreasurer: true }, async (c) => {
      const req = await c.query(
        `INSERT INTO loan_requests (group_id, fiscal_year_id, membership_id, amount, status, created_by)
         VALUES ($1, $2, $3, 500000, 'pending', $4) RETURNING id`,
        [groupId, fy2027Id, arnoldMem2027, arnoldProfileId],
      );
      return req.rows[0].id as string;
    });

    try {
      await expect(
        withUserContext({ profileId: arnoldProfileId, groupId, isTreasurer: true }, async (c) => {
          await c.query(
            `UPDATE loan_requests SET status = 'approved', decided_by = $1, decided_at = now() WHERE id = $2`,
            [arnoldProfileId, reqId],
          );
        }),
      ).rejects.toThrow(/Separation of duties/);
    } finally {
      await admin.query(`DELETE FROM loan_requests WHERE id = $1`, [reqId]);
    }
  });

  it('blocks mutating or deleting posted ledger_entries and blocks closing a year with pending deposits', async () => {
    const anyLedger = await admin.query(`SELECT id FROM ledger_entries LIMIT 1`);
    const ledgerId = anyLedger.rows[0].id;

    await expect(
      admin.query(`UPDATE ledger_entries SET amount = 999 WHERE id = $1`, [ledgerId]),
    ).rejects.toThrow(/immutable/);

    await expect(
      admin.query(`DELETE FROM ledger_entries WHERE id = $1`, [ledgerId]),
    ).rejects.toThrow(/immutable/);

    // 2027 has pending deposits seeded, so attempting to close 2027 must fail in Postgres!
    await expect(
      withUserContext({ profileId: arnoldProfileId, groupId, isTreasurer: true }, async (c) => {
        await c.query(
          `UPDATE fiscal_years SET status = 'closed', closed_by = $1, approved_by = $2 WHERE id = $3`,
          [arnoldProfileId, kerenProfileId, fy2027Id],
        );
      }),
    ).rejects.toThrow(/pending verification/);
  });
});
