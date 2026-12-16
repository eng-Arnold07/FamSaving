import { NextRequest, NextResponse } from 'next/server';
import { formatUgx } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { adminPool, withUserDb } from '@/lib/db';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }
  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const reason = String(body.reason ?? '').trim();
  const undo = Boolean(body.undo);

  if (!undo && !reason) {
    return NextResponse.json({ error: 'Pick a reason before rejecting.' }, { status: 400 });
  }

  try {
    const depInfo = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const res = await client.query(
          `SELECT id, submitted_by, total_amount, status FROM deposits WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (res.rows.length === 0) throw new Error('Deposit not found.');
        const dep = res.rows[0];

        if (undo) {
          if (dep.status !== 'rejected') throw new Error('Deposit is not rejected.');
          await client.query(
            `UPDATE deposits SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL, reject_reason = NULL WHERE id = $1`,
            [id],
          );
          return null;
        }

        if (dep.status !== 'pending') {
          throw new Error('This deposit has already been reviewed.');
        }

        // PostgreSQL SoD trigger enforces reviewer != submitter and != any beneficiary
        await client.query(
          `UPDATE deposits SET status = 'rejected', reviewed_by = $1, reviewed_at = now(), reject_reason = $2 WHERE id = $3`,
          [session.profileId, reason, id],
        );

        return {
          submittedBy: dep.submitted_by as string,
          totalAmount: Number(dep.total_amount),
        };
      },
    );

    if (depInfo) {
      await adminPool.query(
        `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
         VALUES ($1, $2, 'deposit_rejected', 'Deposit needs fixing', $3, $4)`,
        [
          session.groupId,
          depInfo.submittedBy,
          `Your ${formatUgx(depInfo.totalAmount)} deposit was returned: ${reason}. Open Home to fix and resend.`,
          session.profileId,
        ],
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not reject deposit.' },
      { status: 400 },
    );
  }
}
