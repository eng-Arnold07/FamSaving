import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

export async function POST(request: NextRequest) {
  const session = await getAuthSession();
  if (!session) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const id = body.id ? String(body.id) : null;

  await withUserDb(
    { profileId: session.profileId, groupId: session.groupId, isTreasurer: session.isTreasurer },
    async (client) => {
      if (id) {
        await client.query(
          `UPDATE notifications SET read_at = now() WHERE id = $1 AND profile_id = $2`,
          [id, session.profileId],
        );
      } else {
        await client.query(
          `UPDATE notifications SET read_at = now() WHERE profile_id = $1 AND read_at IS NULL`,
          [session.profileId],
        );
      }
    },
  );
  return NextResponse.json({ ok: true });
}
