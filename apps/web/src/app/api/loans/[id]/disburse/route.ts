import { NextRequest, NextResponse } from 'next/server';
import { computeMonthlyLoanInterest, formatUgx } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { adminPool, withUserDb } from '@/lib/db';
import { savePrivateReceipt } from '@/lib/storage';

/**
 * Records a loan payout (disbursement) from an approved loan request.
 * Posts loan_disbursed AND the payout month's loan_interest_charged (if <= saving_months).
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }
  const { id: requestId } = await context.params;

  try {
    const formData = await request.formData();
    const amount = Number(formData.get('amount') ?? 0);
    const disbursedOn = String(formData.get('disbursedOn') ?? '').trim();
    const receiptFile = formData.get('receipt');

    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Enter the payout amount.' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(disbursedOn)) {
      return NextResponse.json({ error: 'Pick the payout date.' }, { status: 400 });
    }
    if (!(receiptFile instanceof File) || receiptFile.size === 0) {
      return NextResponse.json({ error: 'Add a photo of the transfer receipt.' }, { status: 400 });
    }

    const saved = await savePrivateReceipt(
      Buffer.from(await receiptFile.arrayBuffer()),
      receiptFile.name,
      `${session.fiscalYear}/loans`,
    );

    const out = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const reqRes = await client.query(
          `SELECT lr.id, lr.fiscal_year_id, lr.membership_id, lr.status, m.profile_id
           FROM loan_requests lr
           JOIN memberships m ON m.id = lr.membership_id
           WHERE lr.id = $1 FOR UPDATE`,
          [requestId],
        );
        if (reqRes.rows.length === 0) throw new Error('Loan request not found.');
        const reqRow = reqRes.rows[0];
        if (reqRow.status !== 'approved') {
          throw new Error('Only approved loan requests can be paid out.');
        }

        const fyRes = await client.query(
          `SELECT saving_months, loan_rate_monthly_bps, status FROM fiscal_years WHERE id = $1`,
          [reqRow.fiscal_year_id],
        );
        const fy = fyRes.rows[0];
        if (fy.status === 'closed') throw new Error('Fiscal year is closed.');

        const disbursedMonth = Number(disbursedOn.slice(5, 7));

        // PostgreSQL SoD trigger enforces approved_by != borrower
        const loanRes = await client.query(
          `INSERT INTO loans (
            group_id, fiscal_year_id, membership_id, loan_request_id, principal,
            disbursed_on, disbursement_receipt_path, status, approved_by, created_by
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', $8, $8) RETURNING id`,
          [
            session.groupId,
            reqRow.fiscal_year_id,
            reqRow.membership_id,
            requestId,
            amount,
            disbursedOn,
            saved.relativePath,
            session.profileId,
          ],
        );
        const loanId: string = loanRes.rows[0].id;

        await client.query(`UPDATE loan_requests SET status = 'disbursed' WHERE id = $1`, [requestId]);

        await client.query(
          `INSERT INTO ledger_entries (
            group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
          ) VALUES ($1, $2, $3, 'loan_disbursed', $4, $5, 'loan', $6, $7)`,
          [session.groupId, reqRow.fiscal_year_id, reqRow.membership_id, amount, disbursedMonth, loanId, session.profileId],
        );

        // Charge payout month's interest immediately if within saving_months (Jan-Nov)
        if (disbursedMonth <= Number(fy.saving_months)) {
          const interest = computeMonthlyLoanInterest(amount, Number(fy.loan_rate_monthly_bps));
          if (interest > 0) {
            await client.query(
              `INSERT INTO ledger_entries (
                group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
              ) VALUES ($1, $2, $3, 'loan_interest_charged', $4, $5, 'loan', $6, $7)`,
              [session.groupId, reqRow.fiscal_year_id, reqRow.membership_id, interest, disbursedMonth, loanId, session.profileId],
            );
          }
        }

        return { loanId, borrowerProfileId: reqRow.profile_id as string };
      },
    );

    await adminPool.query(
      `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
       VALUES ($1, $2, 'loan_disbursed', 'Loan paid out', $3, $4)`,
      [
        session.groupId,
        out.borrowerProfileId,
        `Your loan of ${formatUgx(amount)} was recorded as paid out.`,
        session.profileId,
      ],
    );

    return NextResponse.json({ ok: true, loanId: out.loanId }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not record loan payout.' },
      { status: 400 },
    );
  }
}
