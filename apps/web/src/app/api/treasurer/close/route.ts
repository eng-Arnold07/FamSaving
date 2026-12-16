import { NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';
import { loadFiscalYearState } from '@/lib/server-data';

/**
 * Starts or refreshes the Year-End Close draft (status = 'closing'),
 * blocks while any deposit is pending, and writes draft year_end_results.
 */
export async function POST() {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  try {
    const state = await loadFiscalYearState(session.fiscalYearId);
    if (state.fiscalYear.status === 'closed') {
      return NextResponse.json({ error: 'This year is already closed.' }, { status: 400 });
    }

    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        // Postgres trigger enforces 0 pending deposits when setting status = 'closing'
        await client.query(
          `UPDATE fiscal_years
           SET status = 'closing', closed_by = $1
           WHERE id = $2`,
          [session.profileId, session.fiscalYearId],
        );

        for (const m of state.closedToday.members) {
          await client.query(
            `INSERT INTO year_end_results (
              group_id, fiscal_year_id, membership_id, savings, principal_owed, interest_owed,
              fees_owed, share_months_num, share_months_den, pool_a_share, pool_b_share,
              payout_exact, payout_rounded, created_by
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
            ON CONFLICT (fiscal_year_id, membership_id) DO UPDATE SET
              savings = EXCLUDED.savings,
              principal_owed = EXCLUDED.principal_owed,
              interest_owed = EXCLUDED.interest_owed,
              fees_owed = EXCLUDED.fees_owed,
              share_months_num = EXCLUDED.share_months_num,
              share_months_den = EXCLUDED.share_months_den,
              pool_a_share = EXCLUDED.pool_a_share,
              pool_b_share = EXCLUDED.pool_b_share,
              payout_exact = EXCLUDED.payout_exact,
              payout_rounded = EXCLUDED.payout_rounded`,
            [
              session.groupId,
              session.fiscalYearId,
              m.membershipId,
              m.savingsTotal,
              m.principalOwed,
              m.interestOwed,
              m.feesOwed,
              m.shareMonthsRational.num.toString(),
              m.shareMonthsRational.den.toString(),
              m.poolAShareRounded,
              m.poolBShareRounded,
              m.payoutExactWhole,
              m.payoutRounded,
              session.profileId,
            ],
          );
        }
      },
    );

    return NextResponse.json({
      ok: true,
      summary: {
        totalPayoutExact: state.closedToday.totalPayoutExact,
        totalPayoutRounded: state.closedToday.totalPayoutRounded,
        roundingDifference: state.closedToday.roundingDifference,
        poolA: state.closedToday.poolA,
        poolB: state.closedToday.poolB,
        totalShareMonths: state.closedToday.totalShareMonths,
      },
      cashCheck: state.cashCheck,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not prepare year-end close.' },
      { status: 400 },
    );
  }
}
