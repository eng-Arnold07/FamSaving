import { NextRequest, NextResponse } from 'next/server';
import { formatUgx, splitRepayment } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { adminPool, withUserDb } from '@/lib/db';

/**
 * Treasurer direct loan repayment entry (clears interest first, then principal).
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }
  const { id: loanId } = await context.params;
  const body = await request.json().catch(() => ({}));
  const amount = Number(body.amount ?? 0);
  const paidOn = String(body.paidOn ?? '').trim();

  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return NextResponse.json({ error: 'Enter the repayment amount.' }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
    return NextResponse.json({ error: 'Pick the repayment date.' }, { status: 400 });
  }
  const effectiveMonth = Number(paidOn.slice(5, 7));

  try {
    const out = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const loanRes = await client.query(
          `SELECT l.id, l.fiscal_year_id, l.membership_id, l.status, m.profile_id
           FROM loans l
           JOIN memberships m ON m.id = l.membership_id
           WHERE l.id = $1 FOR UPDATE`,
          [loanId],
        );
        if (loanRes.rows.length === 0) throw new Error('Loan not found.');
        const loan = loanRes.rows[0];

        const balRes = await client.query(
          `SELECT
             COALESCE(SUM(CASE WHEN type = 'loan_disbursed' THEN amount ELSE 0 END), 0) -
             COALESCE(SUM(CASE WHEN type = 'loan_repayment_principal' THEN amount ELSE 0 END), 0) AS principal_owed,
             COALESCE(SUM(CASE WHEN type = 'loan_interest_charged' THEN amount ELSE 0 END), 0) -
             COALESCE(SUM(CASE WHEN type = 'loan_repayment_interest' THEN amount ELSE 0 END), 0) AS interest_owed
           FROM ledger_entries
           WHERE fiscal_year_id = $1 AND source_id = $2`,
          [loan.fiscal_year_id, loanId],
        );
        const principalOwed = Number(balRes.rows[0].principal_owed);
        const interestOwed = Number(balRes.rows[0].interest_owed);
        const split = splitRepayment(amount, interestOwed, principalOwed);

        if (split.interestPaid > 0) {
          await client.query(
            `INSERT INTO ledger_entries (
              group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
            ) VALUES ($1, $2, $3, 'loan_repayment_interest', $4, $5, 'loan_repayment', $6, $7)`,
            [session.groupId, loan.fiscal_year_id, loan.membership_id, split.interestPaid, effectiveMonth, loanId, session.profileId],
          );
        }
        if (split.principalPaid > 0) {
          await client.query(
            `INSERT INTO ledger_entries (
              group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
            ) VALUES ($1, $2, $3, 'loan_repayment_principal', $4, $5, 'loan_repayment', $6, $7)`,
            [session.groupId, loan.fiscal_year_id, loan.membership_id, split.principalPaid, effectiveMonth, loanId, session.profileId],
          );
        }

        const remaining = principalOwed - split.principalPaid + (interestOwed - split.interestPaid);
        if (remaining === 0) {
          await client.query(`UPDATE loans SET status = 'repaid' WHERE id = $1`, [loanId]);
        }

        return { borrowerProfileId: loan.profile_id as string, remaining };
      },
    );

    await adminPool.query(
      `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
       VALUES ($1, $2, 'loan_repayment', 'Loan repayment recorded', $3, $4)`,
      [
        session.groupId,
        out.borrowerProfileId,
        `Your repayment of ${formatUgx(amount)} was recorded. Remaining loan balance: ${formatUgx(out.remaining)}.`,
        session.profileId,
      ],
    );

    return NextResponse.json({ ok: true, remaining: out.remaining });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not record repayment.' },
      { status: 400 },
    );
  }
}
