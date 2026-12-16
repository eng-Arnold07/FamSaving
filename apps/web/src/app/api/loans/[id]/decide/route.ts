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
  const decision = String(body.decision ?? '');
  const declineReason = String(body.reason ?? '').trim() || null;

  if (decision !== 'approved' && decision !== 'declined') {
    return NextResponse.json({ error: 'Pick approve or decline.' }, { status: 400 });
  }
  if (decision === 'declined' && !declineReason) {
    return NextResponse.json({ error: 'Add a short reason for declining.' }, { status: 400 });
  }

  try {
    const info = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const res = await client.query(
          `SELECT lr.id, lr.amount, lr.status, m.profile_id
           FROM loan_requests lr
           JOIN memberships m ON m.id = lr.membership_id
           WHERE lr.id = $1 FOR UPDATE`,
          [id],
        );
        if (res.rows.length === 0) throw new Error('Loan request not found.');
        const row = res.rows[0];
        if (row.status !== 'pending') {
          throw new Error('This loan request was already decided.');
        }

        // PostgreSQL SoD trigger enforces decided_by != borrower's profile_id
        await client.query(
          `UPDATE loan_requests
           SET status = $1, decided_by = $2, decided_at = now(), decline_reason = $3
           WHERE id = $4`,
          [decision, session.profileId, declineReason, id],
        );

        return {
          borrowerProfileId: row.profile_id as string,
          amount: Number(row.amount),
        };
      },
    );

    await adminPool.query(
      `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        session.groupId,
        info.borrowerProfileId,
        decision === 'approved' ? 'loan_approved' : 'loan_declined',
        decision === 'approved' ? 'Loan approved' : 'Loan request declined',
        decision === 'approved'
          ? `Your loan request for ${formatUgx(info.amount)} is approved. A treasurer will send the payout soon.`
          : `Your loan request for ${formatUgx(info.amount)} was declined: ${declineReason}.`,
        session.profileId,
      ],
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not update loan request.' },
      { status: 400 },
    );
  }
}
