import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

/**
 * Treasurer manual late fee charge or waiver (PRD T5).
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }
  const { id: membershipId } = await context.params;
  const body = await request.json().catch(() => ({}));
  const mode = String(body.mode ?? 'charge'); // 'charge' | 'waive'
  const amount = Number(body.amount ?? 0);
  const month = Number(body.month ?? 1);
  const reason = String(body.reason ?? '').trim();

  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return NextResponse.json({ error: 'Enter a whole UGX amount.' }, { status: 400 });
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return NextResponse.json({ error: 'Pick a valid month.' }, { status: 400 });
  }
  if (!reason) {
    return NextResponse.json({ error: 'Add a short reason.' }, { status: 400 });
  }

  try {
    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const memRes = await client.query(
          `SELECT fiscal_year_id FROM memberships WHERE id = $1`,
          [membershipId],
        );
        if (memRes.rows.length === 0) throw new Error('Member not found.');
        const fyId = memRes.rows[0].fiscal_year_id;
        const signedAmount = mode === 'waive' ? -amount : amount;

        await client.query(
          `INSERT INTO ledger_entries (
            group_id, fiscal_year_id, membership_id, type, amount, effective_month,
            source_type, reason, created_by
          ) VALUES ($1, $2, $3, 'late_fee_charged', $4, $5, $6, $7, $8)`,
          [
            session.groupId,
            fyId,
            membershipId,
            signedAmount,
            month,
            mode === 'waive' ? 'fee_waiver' : 'manual_fee',
            reason,
            session.profileId,
          ],
        );
      },
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not update late fee.' },
      { status: 400 },
    );
  }
}
