import { NextRequest, NextResponse } from 'next/server';
import { getMonthName, isPaymentLate } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';
import { getMemberBorrowingInfo, loadFiscalYearState } from '@/lib/server-data';
import { createSignedReceiptUrl } from '@/lib/storage';

export async function GET(request: NextRequest) {
  const yearParam = request.nextUrl.searchParams.get('year');
  const requestedYear = yearParam ? Number(yearParam) : null;
  const session = await getAuthSession(Number.isInteger(requestedYear) ? requestedYear : null);

  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  try {
    const state = await loadFiscalYearState(session.fiscalYearId);

    const dbData = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const [
          pendingDepsRes,
          pendingLinesRes,
          allDepositsRes,
          loanReqsRes,
          utRes,
          expRes,
          closeSnapRes,
        ] = await Promise.all([
          client.query(
            `SELECT d.id, d.submitted_by, p.full_name AS submitted_by_name, d.total_amount,
                    d.paid_on::text AS paid_on, d.receipt_path, d.receipt_hash, d.status, d.created_at
             FROM deposits d
             JOIN profiles p ON p.id = d.submitted_by
             WHERE d.fiscal_year_id = $1 AND d.status = 'pending'
             ORDER BY d.created_at ASC`,
            [session.fiscalYearId],
          ),
          client.query(
            `SELECT dl.id, dl.deposit_id, dl.beneficiary_membership_id, p.full_name AS beneficiary_name,
                    m.profile_id AS beneficiary_profile_id, m.monthly_commitment,
                    dl.type, dl.amount, dl.for_month, dl.loan_id, dl.note
             FROM deposit_lines dl
             JOIN deposits d ON d.id = dl.deposit_id
             JOIN memberships m ON m.id = dl.beneficiary_membership_id
             JOIN profiles p ON p.id = m.profile_id
             WHERE d.fiscal_year_id = $1 AND d.status = 'pending'`,
            [session.fiscalYearId],
          ),
          client.query(
            `SELECT id, submitted_by, total_amount, paid_on::text AS paid_on, receipt_hash
             FROM deposits
             WHERE fiscal_year_id = $1 AND status IN ('pending', 'verified')`,
            [session.fiscalYearId],
          ),
          client.query(
            `SELECT lr.id, lr.membership_id, m.profile_id, p.full_name AS member_name,
                    lr.amount, lr.status, lr.decline_reason, lr.created_at, lr.decided_at,
                    dp.full_name AS decided_by_name
             FROM loan_requests lr
             JOIN memberships m ON m.id = lr.membership_id
             JOIN profiles p ON p.id = m.profile_id
             LEFT JOIN profiles dp ON dp.id = lr.decided_by
             WHERE lr.fiscal_year_id = $1
             ORDER BY lr.created_at DESC`,
            [session.fiscalYearId],
          ),
          client.query(
            `SELECT id, period_end::text AS period_end, interest_amount, closing_balance, statement_path, created_at
             FROM unit_trust_statements
             WHERE fiscal_year_id = $1
             ORDER BY period_end DESC, created_at DESC`,
            [session.fiscalYearId],
          ),
          client.query(
            `SELECT id, spent_on::text AS spent_on, category, amount, note, receipt_path, created_at
             FROM expenses
             WHERE fiscal_year_id = $1
             ORDER BY spent_on DESC, created_at DESC`,
            [session.fiscalYearId],
          ),
          client.query(
            `SELECT membership_id, settled_amount, settled_at, payout_rounded, payout_exact
             FROM year_end_results
             WHERE fiscal_year_id = $1`,
            [session.fiscalYearId],
          ),
        ]);

        return {
          pendingDeps: pendingDepsRes.rows,
          pendingLines: pendingLinesRes.rows,
          allDeposits: allDepositsRes.rows,
          loanReqs: loanReqsRes.rows,
          unitTrust: utRes.rows,
          expenses: expRes.rows,
          closeSnapshots: closeSnapRes.rows,
        };
      },
    );

    const linesByDep = new Map<string, typeof dbData.pendingLines>();
    for (const l of dbData.pendingLines) {
      const list = linesByDep.get(l.deposit_id) ?? [];
      list.push(l);
      linesByDep.set(l.deposit_id, list);
    }

    // Build verification queue with "Needs a look" flags & SoD indicator
    const verificationQueue = dbData.pendingDeps.map((d) => {
      const lines = linesByDep.get(d.id) ?? [];
      const paidOn = String(d.paid_on).slice(0, 10);
      const totalAmount = Number(d.total_amount);
      const flags: string[] = [];

      // Check duplicate (same amount + date or same photo hash with another deposit)
      const hasDup = dbData.allDeposits.some(
        (other) =>
          other.id !== d.id &&
          ((Number(other.total_amount) === totalAmount && String(other.paid_on).slice(0, 10) === paidOn) ||
            (d.receipt_hash && other.receipt_hash === d.receipt_hash)),
      );
      if (hasDup) flags.push('Possible duplicate');

      // Check amount mismatch vs monthly commitment or late saving without fee line
      const hasLateFeeLine = lines.some((l) => l.type === 'late_fee');
      for (const l of lines) {
        if (l.type === 'saving') {
          if (Number(l.amount) !== Number(l.monthly_commitment)) {
            flags.push('Amount differs from monthly commitment');
          }
          if (
            l.for_month &&
            Number(l.for_month) <= state.fiscalYear.settings.savingMonths &&
            isPaymentLate(
              paidOn,
              state.fiscalYear.year,
              Number(l.for_month),
              state.fiscalYear.settings.deadlineDay,
            ) &&
            !hasLateFeeLine
          ) {
            flags.push(`Paid late for ${getMonthName(Number(l.for_month))} — pending fee will be added`);
          }
        }
      }

      const isSelf =
        d.submitted_by === session.profileId ||
        lines.some((l) => l.beneficiary_profile_id === session.profileId);

      return {
        id: d.id as string,
        submittedBy: d.submitted_by as string,
        submittedByName: d.submitted_by_name as string,
        totalAmount,
        paidOn,
        receiptUrl: createSignedReceiptUrl(d.receipt_path, session.profileId),
        createdAt: new Date(d.created_at).toISOString(),
        flags: Array.from(new Set(flags)),
        canVerify: !isSelf,
        lines: lines.map((l) => ({
          id: l.id as string,
          beneficiaryMembershipId: l.beneficiary_membership_id as string,
          beneficiaryName: l.beneficiary_name as string,
          type: l.type as 'saving' | 'late_fee' | 'loan_repayment' | 'other',
          amount: Number(l.amount),
          forMonth: l.for_month !== null ? Number(l.for_month) : null,
          loanId: (l.loan_id as string | null) ?? null,
          note: (l.note as string | null) ?? null,
        })),
      };
    });

    const settledByMem = new Map(
      dbData.closeSnapshots.map((s) => [
        s.membership_id as string,
        {
          settledAmount: Number(s.settled_amount),
          settledAt: s.settled_at ? new Date(s.settled_at).toISOString() : null,
        },
      ]),
    );

    const memberRows = state.closedToday.members.map((m) => {
      const meta = state.members.find((x) => x.membershipId === m.membershipId)!;
      const proj = state.projectedYearEnd.members.find((x) => x.membershipId === m.membershipId)!;
      const borrowing = getMemberBorrowingInfo(state, m.membershipId);
      const settled = settledByMem.get(m.membershipId);

      // Behind on savings check (for active members, any past month < currentMonth unpaid)
      let missedMonths = 0;
      if (meta.status === 'active' && state.fiscalYear.status !== 'closed') {
        for (let mo = meta.joinedMonth; mo < Math.min(state.currentMonth, state.fiscalYear.settings.savingMonths + 1); mo++) {
          if ((m.savingsByMonth[mo] ?? 0) < meta.monthlyCommitment) missedMonths++;
        }
      }

      return {
        membershipId: m.membershipId,
        profileId: meta.profileId,
        name: m.name,
        phone: meta.phone,
        role: meta.role,
        status: meta.status,
        promotionProposedBy: meta.promotionProposedBy,
        monthlyCommitment: m.monthlyCommitment,
        savingsTotal: m.savingsTotal,
        principalOwed: m.principalOwed,
        interestOwed: m.interestOwed,
        loanTotalOwed: m.loanTotalOwed,
        feesOwed: m.feesOwed,
        shareMonths: m.shareMonths,
        poolAShare: m.poolAShareRounded,
        poolBShare: m.poolBShareRounded,
        payoutClosedToday: m.payoutRounded,
        payoutExactToday: m.payoutExactWhole,
        payoutProjected: proj.payoutRounded,
        missedMonths,
        loanExceedsRemainingSavings: m.loanTotalOwed > borrowing.remainingExpectedSavings && m.loanTotalOwed > 0,
        remainingExpectedSavings: borrowing.remainingExpectedSavings,
        settledAmount: settled?.settledAmount ?? m.payoutSettled,
        settledAt: settled?.settledAt ?? null,
      };
    });

    // Build Attention List (PRD T1)
    const attention: Array<{ kind: string; title: string; detail: string; href: string }> = [];
    if (verificationQueue.length > 0) {
      attention.push({
        kind: 'pending_deposits',
        title: `${verificationQueue.length} deposit${verificationQueue.length === 1 ? '' : 's'} waiting to be checked`,
        detail: 'Oldest receipts are at the top of the queue.',
        href: '/group/verify',
      });
    }
    const pendingJoins = memberRows.filter((m) => m.status === 'pending');
    if (pendingJoins.length > 0) {
      attention.push({
        kind: 'pending_joins',
        title: `${pendingJoins.length} new member${pendingJoins.length === 1 ? '' : 's'} waiting for approval`,
        detail: pendingJoins.map((m) => m.name).join(', '),
        href: '/group/members',
      });
    }
    const pendingLoans = dbData.loanReqs.filter((r) => r.status === 'pending');
    if (pendingLoans.length > 0) {
      attention.push({
        kind: 'pending_loans',
        title: `${pendingLoans.length} loan request${pendingLoans.length === 1 ? '' : 's'} to review`,
        detail: pendingLoans.map((r) => r.member_name).join(', '),
        href: '/group/loans',
      });
    }
    for (const m of memberRows) {
      if (m.missedMonths > 0) {
        attention.push({
          kind: 'behind',
          title: `${m.name} is behind on savings`,
          detail: `${m.missedMonths} earlier month${m.missedMonths === 1 ? '' : 's'} unpaid.`,
          href: `/group/members/${m.membershipId}`,
        });
      }
      if (m.loanExceedsRemainingSavings) {
        attention.push({
          kind: 'loan_risk',
          title: `${m.name}'s loan exceeds remaining expected savings`,
          detail: `Loan balance UGX ${m.loanTotalOwed.toLocaleString()} vs remaining expected UGX ${m.remainingExpectedSavings.toLocaleString()}.`,
          href: `/group/members/${m.membershipId}`,
        });
      }
      if (m.payoutProjected < 0) {
        attention.push({
          kind: 'negative_payout',
          title: `${m.name}'s projected payout is negative`,
          detail: `Projected −UGX ${Math.abs(m.payoutProjected).toLocaleString()} to pay in at year end.`,
          href: `/group/members/${m.membershipId}`,
        });
      }
    }

    const nameByMem = new Map(state.members.map((m) => [m.membershipId, m.name]));

    return NextResponse.json({
      session,
      fiscalYear: state.fiscalYear,
      todayIso: state.todayIso,
      currentMonth: state.currentMonth,
      members: memberRows,
      totals: {
        totalSavings: state.closedToday.totalSavings,
        totalPrincipalDisbursed: state.closedToday.totalPrincipalDisbursed,
        totalLoanOwed: state.closedToday.totalLoanOwed,
        totalLoanInterestCharged: state.closedToday.totalLoanInterestCharged,
        totalLoanInterestPaid: state.closedToday.totalLoanInterestPaid,
        totalLateFeesCharged: state.closedToday.totalLateFeesCharged,
        totalLateFeesPaid: state.closedToday.totalLateFeesPaid,
        totalLateFeesOwed: state.closedToday.totalLateFeesOwed,
        totalUnitTrustInterest: state.closedToday.totalUnitTrustInterest,
        totalGroupExpenses: state.closedToday.totalGroupExpenses,
        poolA: state.closedToday.poolA,
        poolB: state.closedToday.poolB,
        totalShareMonths: state.closedToday.totalShareMonths,
        totalPayoutExactToday: state.closedToday.totalPayoutExact,
        totalPayoutRoundedToday: state.closedToday.totalPayoutRounded,
        roundingDifferenceToday: state.closedToday.roundingDifference,
        totalPayoutProjected: state.projectedYearEnd.totalPayoutRounded,
      },
      cashCheck: {
        ...state.cashCheck,
        latestStatementDate: state.latestStatementDate,
      },
      attention,
      verificationQueue,
      loanRequests: dbData.loanReqs.map((r) => {
        const borrowing = getMemberBorrowingInfo(state, r.membership_id);
        const closedMem = state.closedToday.members.find((x) => x.membershipId === r.membership_id);
        return {
          id: r.id as string,
          membershipId: r.membership_id as string,
          memberName: r.member_name as string,
          amount: Number(r.amount),
          status: r.status as string,
          declineReason: (r.decline_reason as string | null) ?? null,
          decidedByName: (r.decided_by_name as string | null) ?? null,
          createdAt: new Date(r.created_at).toISOString(),
          canDecide: r.profile_id !== session.profileId,
          borrowing,
          savingsToDate: closedMem?.savingsTotal ?? 0,
          currentLoanOwed: closedMem?.loanTotalOwed ?? 0,
          exceedsRemainingSavings: Number(r.amount) > borrowing.remainingExpectedSavings,
        };
      }),
      loans: state.loans.map((l) => ({
        id: l.id,
        membershipId: l.membershipId,
        memberName: nameByMem.get(l.membershipId) ?? 'Member',
        principal: l.principal,
        disbursedOn: l.disbursedOn,
        status: l.status,
        approvedByName: l.approvedByName,
        disbursementReceiptUrl: l.disbursementReceiptPath
          ? createSignedReceiptUrl(l.disbursementReceiptPath, session.profileId)
          : null,
        schedule: l.schedule,
      })),
      unitTrustStatements: dbData.unitTrust.map((u) => ({
        id: u.id,
        periodEnd: String(u.period_end).slice(0, 10),
        interestAmount: Number(u.interest_amount),
        closingBalance: u.closing_balance !== null ? Number(u.closing_balance) : null,
        statementUrl: u.statement_path ? createSignedReceiptUrl(u.statement_path, session.profileId) : null,
      })),
      expenses: dbData.expenses.map((e) => ({
        id: e.id,
        spentOn: String(e.spent_on).slice(0, 10),
        category: e.category,
        amount: Number(e.amount),
        note: e.note,
        receiptUrl: e.receipt_path ? createSignedReceiptUrl(e.receipt_path, session.profileId) : null,
      })),
    });
  } catch (err) {
    console.error('Treasurer overview error:', err);
    return NextResponse.json({ error: 'Could not load group overview.' }, { status: 500 });
  }
}
