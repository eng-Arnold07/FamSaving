import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getAuthSession();
  if (!session) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }
  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const restore = Boolean(body.restore);

  try {
    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: session.isTreasurer },
      async (client) => {
        const res = await client.query(`SELECT id, submitted_by, status FROM deposits WHERE id = $1`, [id]);
        if (res.rows.length === 0) throw new Error('Deposit not found.');
        const dep = res.rows[0];
        if (dep.submitted_by !== session.profileId) {
          throw new Error('Only the sender can withdraw this deposit.');
        }

        if (restore) {
          if (dep.status !== 'withdrawn') throw new Error('Deposit is not withdrawn.');
          await client.query(`UPDATE deposits SET status = 'pending' WHERE id = $1`, [id]);
        } else {
          if (dep.status !== 'pending') {
            throw new Error('Only pending deposits can be withdrawn.');
          }
          await client.query(`UPDATE deposits SET status = 'withdrawn' WHERE id = $1`, [id]);
        }
      },
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not update deposit.' },
      { status: 400 },
    );
  }
}
