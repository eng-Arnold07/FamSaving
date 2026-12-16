import { NextResponse } from 'next/server';
import { formatUgx } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { adminPool, withUserDb } from '@/lib/db';
import { loadFiscalYearState } from '@/lib/server-data';

/**
 * Second treasurer approves and locks the year-end close (PRD T7).
 * PostgreSQL trigger enforces approved_by != closed_by and 0 pending deposits.
 */
export async function POST() {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  try {
    const state = await loadFiscalYearState(session.fiscalYearId);
    if (state.fiscalYear.status !== 'closing') {
      return NextResponse.json(
        { error: 'Start the close draft first before second-treasurer approval.' },
        { status: 400 },
      );
    }

    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        await client.query(
          `UPDATE fiscal_years
           SET status = 'closed', approved_by = $1, closed_at = now()
           WHERE id = $2`,
          [session.profileId, session.fiscalYearId],
        );
      },
    );

    // Notify every member that their year-end statement is ready
    for (const m of state.members) {
      const row = state.closedToday.members.find((x) => x.membershipId === m.membershipId);
      await adminPool.query(
        `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
         VALUES ($1, $2, 'year_closed', $3, $4, $5)`,
        [
          session.groupId,
          m.profileId,
          `${state.fiscalYear.year} statement ready`,
          `The ${state.fiscalYear.year} year is closed. Your final payout is ${formatUgx(row?.payoutRounded ?? 0)}. Download your PDF statement in Me.`,
          session.profileId,
        ],
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not approve year-end close.' },
      { status: 400 },
    );
  }
}
