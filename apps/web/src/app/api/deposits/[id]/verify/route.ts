import { NextRequest, NextResponse } from 'next/server';
import {
  computeLateFee,
  formatUgx,
  getMonthName,
  isPaymentLate,
  splitRepayment,
  validateAllocationLines,
  type AllocationLine,
} from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { adminPool, withUserDb } from '@/lib/db';
import { loadFiscalYearState } from '@/lib/server-data';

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
  const editedLines = body.lines as AllocationLine[] | undefined;

  try {
    const result = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const depRes = await client.query(
          `SELECT id, fiscal_year_id, submitted_by, total_amount, paid_on::text AS paid_on, status
           FROM deposits WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (depRes.rows.length === 0) throw new Error('Deposit not found.');
        const dep = depRes.rows[0];
        if (dep.status !== 'pending') {
          throw new Error('This deposit has already been reviewed.');
        }

        const fyRes = await client.query(`SELECT * FROM fiscal_years WHERE id = $1`, [dep.fiscal_year_id]);
        const fy = fyRes.rows[0];
        if (fy.status === 'closed') {
          throw new Error('This fiscal year is closed.');
        }
        const settings = {
          year: Number(fy.year),
          shareUnit: Number(fy.share_unit),
          minCommitment: Number(fy.min_commitment),
          savingMonths: Number(fy.saving_months),
          deadlineDay: Number(fy.deadline_day),
          lateFeePerShare: Number(fy.late_fee_per_share),
          loanRateMonthlyBps: Number(fy.loan_rate_monthly_bps),
          loanLimitMultiplier: Number(fy.loan_limit_multiplier),
          roundingUnit: Number(fy.rounding_unit),
          carryNegativeBalance: Boolean(fy.carry_negative_balance),
        };

        // If treasurer edited allocation lines before verifying, validate and persist them
        if (editedLines && editedLines.length > 0) {
          const check = validateAllocationLines(Number(dep.total_amount), editedLines);
          if (!check.valid) throw new Error(check.error ?? 'Split lines do not match total.');
          await client.query(`DELETE FROM deposit_lines WHERE deposit_id = $1`, [id]);
          for (const line of editedLines) {
            await client.query(
              `INSERT INTO deposit_lines (
                group_id, deposit_id, beneficiary_membership_id, type, amount, for_month, loan_id, note, created_by
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
              [
                session.groupId,
                id,
                line.beneficiaryMembershipId,
                line.type,
                line.amount,
                line.forMonth ?? null,
                line.loanId ?? null,
                line.note ?? null,
                session.profileId,
              ],
            );
          }
        }

        const linesRes = await client.query(
          `SELECT id, beneficiary_membership_id, type, amount, for_month, loan_id, note
           FROM deposit_lines WHERE deposit_id = $1`,
          [id],
        );
        const lines = linesRes.rows;

        // Mark verified — PostgreSQL SoD trigger enforces reviewer != submitter and != any beneficiary!
        await client.query(
          `UPDATE deposits SET status = 'verified', reviewed_by = $1, reviewed_at = now() WHERE id = $2`,
          [session.profileId, id],
        );

        const paidOn = String(dep.paid_on).slice(0, 10);
        const paidMonth = Number(paidOn.slice(5, 7));
        const affectedMemberships = new Set<string>();
        const lateFeesAutoCharged: Array<{ membershipId: string; month: number; amount: number }> = [];

        // Track late fees explicitly included in this receipt by (membership, month)
        const paidLateFeeByKey = new Map<string, number>();
        for (const l of lines) {
          if (l.type === 'late_fee' && l.for_month) {
            const key = `${l.beneficiary_membership_id}:${l.for_month}`;
            paidLateFeeByKey.set(key, (paidLateFeeByKey.get(key) ?? 0) + Number(l.amount));
          }
        }

        // Post immutable ledger entries for every line
        for (const l of lines) {
          const memId = l.beneficiary_membership_id as string;
          const amount = Number(l.amount);
          const forMonth = l.for_month !== null ? Number(l.for_month) : paidMonth;
          affectedMemberships.add(memId);

          if (l.type === 'saving') {
            await client.query(
              `INSERT INTO ledger_entries (
                group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
              ) VALUES ($1, $2, $3, 'saving', $4, $5, 'deposit', $6, $7)`,
              [session.groupId, dep.fiscal_year_id, memId, amount, forMonth, id, session.profileId],
            );

            // Late-fee check on verify (PRD T2): if paid after that month's deadline, charge late fee!
            if (
              forMonth <= settings.savingMonths &&
              isPaymentLate(paidOn, settings.year, forMonth, settings.deadlineDay)
            ) {
              const requiredFee = computeLateFee(amount, settings);
              if (requiredFee > 0) {
                await client.query(
                  `INSERT INTO ledger_entries (
                    group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, reason, created_by
                  ) VALUES ($1, $2, $3, 'late_fee_charged', $4, $5, 'deposit', $6, $7, $8)`,
                  [
                    session.groupId,
                    dep.fiscal_year_id,
                    memId,
                    requiredFee,
                    forMonth,
                    id,
                    `Paid after ${getMonthName(forMonth)} deadline`,
                    session.profileId,
                  ],
                );
                const covered = paidLateFeeByKey.get(`${memId}:${forMonth}`) ?? 0;
                if (covered < requiredFee) {
                  lateFeesAutoCharged.push({
                    membershipId: memId,
                    month: forMonth,
                    amount: requiredFee - covered,
                  });
                }
              }
            }
          } else if (l.type === 'late_fee') {
            await client.query(
              `INSERT INTO ledger_entries (
                group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
              ) VALUES ($1, $2, $3, 'late_fee_paid', $4, $5, 'deposit', $6, $7)`,
              [session.groupId, dep.fiscal_year_id, memId, amount, forMonth, id, session.profileId],
            );
          } else if (l.type === 'loan_repayment') {
            if (!l.loan_id) throw new Error('Loan repayment line requires a loan.');
            // Compute current interest owed and principal owed on this loan
            const balRes = await client.query(
              `SELECT
                 COALESCE(SUM(CASE WHEN type = 'loan_disbursed' THEN amount ELSE 0 END), 0) -
                 COALESCE(SUM(CASE WHEN type = 'loan_repayment_principal' THEN amount ELSE 0 END), 0) AS principal_owed,
                 COALESCE(SUM(CASE WHEN type = 'loan_interest_charged' THEN amount ELSE 0 END), 0) -
                 COALESCE(SUM(CASE WHEN type = 'loan_repayment_interest' THEN amount ELSE 0 END), 0) AS interest_owed
               FROM ledger_entries
               WHERE fiscal_year_id = $1 AND source_id = $2`,
              [dep.fiscal_year_id, l.loan_id],
            );
            const principalOwed = Number(balRes.rows[0].principal_owed);
            const interestOwed = Number(balRes.rows[0].interest_owed);
            const split = splitRepayment(amount, interestOwed, principalOwed);

            if (split.interestPaid > 0) {
              await client.query(
                `INSERT INTO ledger_entries (
                  group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
                ) VALUES ($1, $2, $3, 'loan_repayment_interest', $4, $5, 'deposit', $6, $7)`,
                [session.groupId, dep.fiscal_year_id, memId, split.interestPaid, paidMonth, l.loan_id, session.profileId],
              );
            }
            if (split.principalPaid > 0) {
              await client.query(
                `INSERT INTO ledger_entries (
                  group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
                ) VALUES ($1, $2, $3, 'loan_repayment_principal', $4, $5, 'deposit', $6, $7)`,
                [session.groupId, dep.fiscal_year_id, memId, split.principalPaid, paidMonth, l.loan_id, session.profileId],
              );
            }
            if (principalOwed - split.principalPaid === 0 && interestOwed - split.interestPaid === 0) {
              await client.query(`UPDATE loans SET status = 'repaid' WHERE id = $1`, [l.loan_id]);
            }
          }
        }

        return {
          fiscalYearId: dep.fiscal_year_id as string,
          totalAmount: Number(dep.total_amount),
          affectedMemberships: Array.from(affectedMemberships),
          lateFeesAutoCharged,
        };
      },
    );

    // Recompute projected payouts and notify affected members with exact updated result (UX §7)
    const state = await loadFiscalYearState(result.fiscalYearId);
    for (const memId of result.affectedMemberships) {
      const m = state.members.find((x) => x.membershipId === memId);
      const proj = state.projectedYearEnd.members.find((x) => x.membershipId === memId);
      if (!m || !proj) continue;
      const autoFee = result.lateFeesAutoCharged.find((f) => f.membershipId === memId);
      const feeMsg = autoFee
        ? ` A pending late fee of ${formatUgx(autoFee.amount)} was added for ${getMonthName(autoFee.month)}.`
        : '';
      await adminPool.query(
        `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
         VALUES ($1, $2, 'deposit_verified', 'Deposit verified', $3, $4)`,
        [
          session.groupId,
          m.profileId,
          `Your ${formatUgx(result.totalAmount)} deposit is verified. Projected payout: ${formatUgx(proj.payoutRounded)}.${feeMsg}`,
          session.profileId,
        ],
      );
    }

    return NextResponse.json({
      ok: true,
      lateFeesAutoCharged: result.lateFeesAutoCharged,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not verify deposit.' },
      { status: 400 },
    );
  }
}
