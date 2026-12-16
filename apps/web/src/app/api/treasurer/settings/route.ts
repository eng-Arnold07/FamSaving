import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

export async function PATCH(request: NextRequest) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const shareUnit = Number(body.shareUnit);
    const minCommitment = Number(body.minCommitment);
    const savingMonths = Number(body.savingMonths);
    const deadlineDay = Number(body.deadlineDay);
    const lateFeePerShare = Number(body.lateFeePerShare);
    const loanRateMonthlyBps = Number(body.loanRateMonthlyBps);
    const loanLimitMultiplier = Number(body.loanLimitMultiplier);
    const roundingUnit = Number(body.roundingUnit);
    const carryNegativeBalance = Boolean(body.carryNegativeBalance);

    if (
      !Number.isInteger(shareUnit) ||
      shareUnit <= 0 ||
      !Number.isInteger(minCommitment) ||
      minCommitment <= 0 ||
      !Number.isInteger(savingMonths) ||
      savingMonths < 1 ||
      savingMonths > 12 ||
      !Number.isInteger(deadlineDay) ||
      deadlineDay < 0 ||
      deadlineDay > 31 ||
      !Number.isInteger(lateFeePerShare) ||
      lateFeePerShare < 0 ||
      !Number.isInteger(loanRateMonthlyBps) ||
      loanRateMonthlyBps < 0 ||
      !Number.isInteger(loanLimitMultiplier) ||
      loanLimitMultiplier < 1 ||
      !Number.isInteger(roundingUnit) ||
      roundingUnit <= 0
    ) {
      return NextResponse.json({ error: 'Check the settings values and try again.' }, { status: 400 });
    }

    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        // PostgreSQL trigger blocks editing once year is closed
        await client.query(
          `UPDATE fiscal_years
           SET share_unit = $1,
               min_commitment = $2,
               saving_months = $3,
               deadline_day = $4,
               late_fee_per_share = $5,
               loan_rate_monthly_bps = $6,
               loan_limit_multiplier = $7,
               rounding_unit = $8,
               carry_negative_balance = $9
           WHERE id = $10`,
          [
            shareUnit,
            minCommitment,
            savingMonths,
            deadlineDay,
            lateFeePerShare,
            loanRateMonthlyBps,
            loanLimitMultiplier,
            roundingUnit,
            carryNegativeBalance,
            session.fiscalYearId,
          ],
        );
      },
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not update settings.' },
      { status: 400 },
    );
  }
}
