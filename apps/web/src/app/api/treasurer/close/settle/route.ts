import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

/**
 * Records settlement of a member's year-end payout (or pay-in if negative balance).
 */
export async function POST(request: NextRequest) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const membershipId = String(body.membershipId ?? '').trim();
  const amount = Number(body.amount ?? 0);

  if (!membershipId || !Number.isSafeInteger(amount) || amount === 0) {
    return NextResponse.json({ error: 'Enter the settled amount.' }, { status: 400 });
  }

  try {
    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        await client.query(
          `INSERT INTO ledger_entries (
            group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, created_by
          ) VALUES ($1, $2, $3, 'payout', $4, 12, 'payout_settlement', $5)`,
          [session.groupId, session.fiscalYearId, membershipId, amount, session.profileId],
        );

        await client.query(
          `UPDATE year_end_results
           SET settled_amount = settled_amount + $1, settled_at = now()
           WHERE fiscal_year_id = $2 AND membership_id = $3`,
          [amount, session.fiscalYearId, membershipId],
        );
      },
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not record payout settlement.' },
      { status: 400 },
    );
  }
}
