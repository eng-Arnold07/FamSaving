import { NextRequest, NextResponse } from 'next/server';
import { formatUgx, formatUgxNumber } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { adminPool, withUserDb } from '@/lib/db';
import { getMemberBorrowingInfo, loadFiscalYearState } from '@/lib/server-data';

export async function POST(request: NextRequest) {
  const session = await getAuthSession();
  if (!session) {
    return NextResponse.json({ error: 'Sign in to request a loan.' }, { status: 401 });
  }
  if (!session.membershipId || session.membershipStatus !== 'active') {
    return NextResponse.json(
      { error: 'Wait for a treasurer to approve your membership first.' },
      { status: 403 },
    );
  }
  if (session.fiscalYearStatus !== 'open') {
    return NextResponse.json({ error: 'This savings year is no longer open.' }, { status: 400 });
  }

  try {
    const body = await request.json();
    const amount = Number(body.amount ?? 0);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Enter the amount you want to borrow.' }, { status: 400 });
    }

    const state = await loadFiscalYearState(session.fiscalYearId);
    const limit = getMemberBorrowingInfo(state, session.membershipId);

    if (amount > limit.availableLimit) {
      return NextResponse.json(
        { error: `You can borrow up to ${formatUgxNumber(limit.availableLimit)}.` },
        { status: 400 },
      );
    }

    const reqId = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: session.isTreasurer },
      async (client) => {
        const res = await client.query(
          `INSERT INTO loan_requests (group_id, fiscal_year_id, membership_id, amount, status, created_by)
           VALUES ($1, $2, $3, $4, 'pending', $5) RETURNING id`,
          [session.groupId, session.fiscalYearId, session.membershipId, amount, session.profileId],
        );
        return res.rows[0].id as string;
      },
    );

    const treasurers = await adminPool.query(
      `SELECT profile_id FROM memberships WHERE fiscal_year_id = $1 AND role = 'treasurer' AND status = 'active' AND profile_id <> $2`,
      [session.fiscalYearId, session.profileId],
    );
    for (const t of treasurers.rows) {
      await adminPool.query(
        `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
         VALUES ($1, $2, 'loan_requested', 'New loan request', $3, $4)`,
        [
          session.groupId,
          t.profile_id,
          `${session.fullName} requested a loan of ${formatUgx(amount)}.`,
          session.profileId,
        ],
      );
    }

    return NextResponse.json({ ok: true, id: reqId }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not send loan request.' },
      { status: 400 },
    );
  }
}
