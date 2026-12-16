import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

/**
 * Two-treasurer member promotion flow (PRD T5):
 * 1st treasurer proposes (sets promotion_proposed_by),
 * 2nd treasurer confirms (Postgres trigger enforces confirmer != proposer).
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
  const action = String(body.action ?? 'propose');

  try {
    const result = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const res = await client.query(`SELECT * FROM memberships WHERE id = $1 FOR UPDATE`, [membershipId]);
        if (res.rows.length === 0) throw new Error('Member not found.');
        const row = res.rows[0];
        if (row.role === 'treasurer') throw new Error('Already a treasurer.');

        if (action === 'confirm') {
          await client.query(`UPDATE memberships SET role = 'treasurer' WHERE id = $1`, [membershipId]);
          return { promoted: true };
        }

        // Propose promotion
        await client.query(
          `UPDATE memberships SET promotion_proposed_by = $1 WHERE id = $2`,
          [session.profileId, membershipId],
        );
        return { promoted: false, awaitingSecondTreasurer: true };
      },
    );

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not update treasurer role.' },
      { status: 400 },
    );
  }
}
