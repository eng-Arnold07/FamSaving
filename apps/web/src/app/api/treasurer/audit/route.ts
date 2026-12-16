import { NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

export async function GET() {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  const rows = await withUserDb(
    { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
    async (client) => {
      const res = await client.query(
        `SELECT a.id, a.action, a.entity, a.entity_id, a.at, p.full_name AS actor_name, a.after
         FROM audit_log a
         LEFT JOIN profiles p ON p.id = a.actor_id
         WHERE a.group_id = $1
         ORDER BY a.at DESC
         LIMIT 100`,
        [session.groupId],
      );
      return res.rows;
    },
  );

  return NextResponse.json({
    entries: rows.map((r) => ({
      id: r.id,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      actorName: r.actor_name ?? 'System',
      at: new Date(r.at).toISOString(),
      summary: r.after?.status
        ? `Status: ${r.after.status}`
        : r.after?.type
          ? `${r.after.type} (${Number(r.after.amount ?? 0).toLocaleString('en-US')})`
          : '',
    })),
  });
}
