import { NextRequest, NextResponse } from 'next/server';
import { computeMonthlyLoanInterest } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';
import { getEffectiveCurrentMonth } from '@/lib/kampala';

/**
 * Idempotent monthly loan interest posting job (PRD Data Model).
 * Posts loan_interest_charged for every active loan for each month from disbursement
 * up to targetMonth (capped at saving_months = November).
 * Protected by unique partial index `idx_ledger_idempotent_loan_interest`.
 */
export async function POST(request: NextRequest) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));

  try {
    const postedCount = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const fyRes = await client.query(`SELECT * FROM fiscal_years WHERE id = $1`, [session.fiscalYearId]);
        const fy = fyRes.rows[0];
        if (fy.status === 'closed') throw new Error('Fiscal year is closed.');

        const savingMonths = Number(fy.saving_months);
        const rateBps = Number(fy.loan_rate_monthly_bps);
        const defaultMonth = getEffectiveCurrentMonth(Number(fy.year), String(fy.status));
        const targetMonth = Math.min(savingMonths, Number(body.throughMonth ?? defaultMonth));

        const loansRes = await client.query(
          `SELECT id, membership_id, principal, disbursed_on::text AS disbursed_on
           FROM loans
           WHERE fiscal_year_id = $1 AND status = 'active'`,
          [session.fiscalYearId],
        );

        let inserted = 0;

        for (const loan of loansRes.rows) {
          const disbursedMonth = Number(String(loan.disbursed_on).slice(5, 7));
          for (let month = disbursedMonth; month <= targetMonth; month++) {
            const exists = await client.query(
              `SELECT 1 FROM ledger_entries
               WHERE fiscal_year_id = $1
                 AND source_id = $2
                 AND effective_month = $3
                 AND type = 'loan_interest_charged'
                 AND reverses_entry_id IS NULL
                 AND amount > 0
               LIMIT 1`,
              [session.fiscalYearId, loan.id, month],
            );
            if (exists.rows.length > 0) continue;

            // Compute principal base at start of month: disbursed - principal repaid in strictly earlier months
            const pRes = await client.query(
              `SELECT
                 COALESCE(SUM(CASE WHEN type = 'loan_disbursed' AND effective_month <= $3 THEN amount ELSE 0 END), 0) -
                 COALESCE(SUM(CASE WHEN type = 'loan_repayment_principal' AND effective_month < $3 THEN amount ELSE 0 END), 0) AS base
               FROM ledger_entries
               WHERE fiscal_year_id = $1 AND source_id = $2`,
              [session.fiscalYearId, loan.id, month],
            );
            const principalBase = Number(pRes.rows[0].base);
            if (principalBase <= 0) continue;

            const interest = computeMonthlyLoanInterest(principalBase, rateBps);
            if (interest > 0) {
              await client.query(
                `INSERT INTO ledger_entries (
                  group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
                ) VALUES ($1, $2, $3, 'loan_interest_charged', $4, $5, 'interest_job', $6, $7)
                ON CONFLICT DO NOTHING`,
                [
                  session.groupId,
                  session.fiscalYearId,
                  loan.membership_id,
                  interest,
                  month,
                  loan.id,
                  session.profileId,
                ],
              );
              inserted++;
            }
          }
        }

        return inserted;
      },
    );

    return NextResponse.json({
      ok: true,
      postedCount,
      message:
        postedCount === 0
          ? 'All loan interest is already up to date.'
          : `Posted ${postedCount} monthly interest charge${postedCount === 1 ? '' : 's'}.`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not run interest job.' },
      { status: 400 },
    );
  }
}
