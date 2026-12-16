import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

/**
 * Reverses a posted immutable ledger entry by posting an opposite-signed entry with a reason (PRD T8).
 */
export async function POST(request: NextRequest) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  const entryId = String(body.entryId ?? '').trim();
  const reason = String(body.reason ?? '').trim();

  if (!entryId || !reason) {
    return NextResponse.json({ error: 'Provide the entry and a reason for reversing it.' }, { status: 400 });
  }

  try {
    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const origRes = await client.query(
          `SELECT le.*, fy.status AS fy_status
           FROM ledger_entries le
           JOIN fiscal_years fy ON fy.id = le.fiscal_year_id
           WHERE le.id = $1`,
          [entryId],
        );
        if (origRes.rows.length === 0) throw new Error('Ledger entry not found.');
        const orig = origRes.rows[0];
        if (orig.fy_status === 'closed') throw new Error('Closed fiscal years cannot be reversed.');
        if (orig.reverses_entry_id) throw new Error('This entry is already a reversal.');

        const existingRev = await client.query(
          `SELECT id FROM ledger_entries WHERE reverses_entry_id = $1 LIMIT 1`,
          [entryId],
        );
        if (existingRev.rows.length > 0) {
          throw new Error('This ledger entry was already reversed.');
        }

        await client.query(
          `INSERT INTO ledger_entries (
            group_id, fiscal_year_id, membership_id, type, amount, effective_month,
            source_type, source_id, reverses_entry_id, reason, created_by
          ) VALUES ($1, $2, $3, $4, $5, $6, 'reversal', $7, $8, $9, $10)`,
          [
            session.groupId,
            orig.fiscal_year_id,
            orig.membership_id,
            orig.type,
            -Number(orig.amount),
            Number(orig.effective_month),
            orig.source_id,
            entryId,
            reason,
            session.profileId,
          ],
        );
      },
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not reverse entry.' },
      { status: 400 },
    );
  }
}
