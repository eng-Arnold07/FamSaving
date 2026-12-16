import { NextRequest, NextResponse } from 'next/server';
import { suggestDepositAllocation } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';
import {
  computeMemberStatusLine,
  getMemberBorrowingInfo,
  loadFiscalYearState,
} from '@/lib/server-data';
import { createSignedReceiptUrl } from '@/lib/storage';

export async function GET(request: NextRequest) {
  const yearParam = request.nextUrl.searchParams.get('year');
  const requestedYear = yearParam ? Number(yearParam) : null;
  const session = await getAuthSession(Number.isInteger(requestedYear) ? requestedYear : null);

  if (!session) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }

  try {
    const state = await loadFiscalYearState(session.fiscalYearId);
    const membershipId = session.membershipId;

    const myClosed = membershipId
      ? state.closedToday.members.find((m) => m.membershipId === membershipId) ?? null
      : null;
    const myProjected = membershipId
      ? state.projectedYearEnd.members.find((m) => m.membershipId === membershipId) ?? null
      : null;

    // Fetch user-scoped records strictly via RLS (`withUserDb`)
    const scoped = await withUserDb(
      {
        profileId: session.profileId,
        groupId: session.groupId,
        isTreasurer: session.isTreasurer,
      },
      async (client) => {
        const [depositsRes, linesRes, loanReqRes, notifRes, auditRes, memberNamesRes, groupTotalsRes] =
          await Promise.all([
            client.query(
              `SELECT d.id, d.submitted_by, d.total_amount, d.paid_on::text AS paid_on,
                      d.receipt_path, d.status, d.reviewed_by, d.reviewed_at, d.reject_reason, d.created_at
               FROM deposits d
               WHERE d.fiscal_year_id = $1
                 AND (
                   d.submitted_by = $2
                   OR EXISTS (
                     SELECT 1 FROM deposit_lines dl
                     WHERE dl.deposit_id = d.id AND dl.beneficiary_membership_id = $3
                   )
                 )
               ORDER BY d.paid_on DESC, d.created_at DESC`,
              [session.fiscalYearId, session.profileId, membershipId],
            ),
            client.query(
              `SELECT dl.id, dl.deposit_id, dl.beneficiary_membership_id, dl.type, dl.amount,
                      dl.for_month, dl.loan_id, dl.note
               FROM deposit_lines dl
               JOIN deposits d ON d.id = dl.deposit_id
               WHERE d.fiscal_year_id = $1
                 AND (
                   d.submitted_by = $2
                   OR dl.beneficiary_membership_id = $3
                 )`,
              [session.fiscalYearId, session.profileId, membershipId],
            ),
            membershipId
              ? client.query(
                  `SELECT id, amount, status, decline_reason, created_at, decided_at
                   FROM loan_requests
                   WHERE fiscal_year_id = $1 AND membership_id = $2
                   ORDER BY created_at DESC`,
                  [session.fiscalYearId, membershipId],
                )
              : Promise.resolve({ rows: [] }),
            client.query(
              `SELECT id, kind, title, body, read_at, created_at
               FROM notifications
               WHERE profile_id = $1
               ORDER BY created_at DESC
               LIMIT 30`,
              [session.profileId],
            ),
            client.query(
              `SELECT id, action, entity, entity_id, at
               FROM audit_log
               WHERE actor_id = $1 OR (after->>'profile_id') = $1::text OR (after->>'submitted_by') = $1::text
               ORDER BY at DESC
               LIMIT 25`,
              [session.profileId],
            ),
            client.query(`SELECT membership_id, profile_id, full_name FROM list_group_member_names($1)`, [
              session.fiscalYearId,
            ]),
            client.query(`SELECT * FROM get_group_totals($1)`, [session.fiscalYearId]),
          ]);

        return {
          deposits: depositsRes.rows,
          lines: linesRes.rows,
          loanRequests: loanReqRes.rows,
          notifications: notifRes.rows,
          auditLog: auditRes.rows,
          memberNames: memberNamesRes.rows,
          groupTotals: groupTotalsRes.rows[0] ?? null,
        };
      },
    );

    const nameByMembershipId = new Map<string, string>(
      scoped.memberNames.map((m) => [m.membership_id as string, m.full_name as string]),
    );
    const nameByProfileId = new Map<string, string>(
      scoped.memberNames.map((m) => [m.profile_id as string, m.full_name as string]),
    );

    const linesByDeposit = new Map<string, Array<{
      id: string;
      beneficiaryMembershipId: string;
      beneficiaryName: string;
      type: string;
      amount: number;
      forMonth: number | null;
      loanId: string | null;
      note: string | null;
    }>>();

    for (const l of scoped.lines) {
      const list = linesByDeposit.get(l.deposit_id) ?? [];
      list.push({
        id: l.id,
        beneficiaryMembershipId: l.beneficiary_membership_id,
        beneficiaryName: nameByMembershipId.get(l.beneficiary_membership_id) ?? 'Member',
        type: l.type,
        amount: Number(l.amount),
        forMonth: l.for_month !== null ? Number(l.for_month) : null,
        loanId: l.loan_id,
        note: l.note,
      });
      linesByDeposit.set(l.deposit_id, list);
    }

    const deposits = scoped.deposits.map((d) => ({
      id: d.id as string,
      submittedBy: d.submitted_by as string,
      submittedByName: nameByProfileId.get(d.submitted_by) ?? session.fullName,
      totalAmount: Number(d.total_amount),
      paidOn: String(d.paid_on).slice(0, 10),
      receiptUrl: createSignedReceiptUrl(d.receipt_path, session.profileId),
      receiptPath: d.receipt_path as string,
      status: d.status as 'pending' | 'verified' | 'rejected' | 'withdrawn',
      rejectReason: (d.reject_reason as string | null) ?? null,
      createdAt: new Date(d.created_at).toISOString(),
      lines: linesByDeposit.get(d.id) ?? [],
    }));

    // Track pending saving months and receipt URL per saving month
    const pendingMonths = new Set<number>();
    const receiptBySavingMonth: Record<number, { depositId: string; receiptUrl: string; status: string }> = {};
    for (const d of deposits) {
      if (d.status === 'withdrawn' || d.status === 'rejected') continue;
      for (const l of d.lines) {
        if (l.type === 'saving' && l.beneficiaryMembershipId === membershipId && l.forMonth) {
          if (d.status === 'pending') pendingMonths.add(l.forMonth);
          if (!receiptBySavingMonth[l.forMonth] || d.status === 'verified') {
            receiptBySavingMonth[l.forMonth] = {
              depositId: d.id,
              receiptUrl: d.receiptUrl,
              status: d.status,
            };
          }
        }
      }
    }

    // Late fees detail per month for this member
    const lateFeesByMonthMap = new Map<number, { month: number; charged: number; paid: number }>();
    if (membershipId) {
      for (const e of state.ledgerEntries) {
        if (e.membershipId !== membershipId) continue;
        if (e.type === 'late_fee_charged' || e.type === 'late_fee_paid') {
          const item = lateFeesByMonthMap.get(e.effectiveMonth) ?? {
            month: e.effectiveMonth,
            charged: 0,
            paid: 0,
          };
          if (e.type === 'late_fee_charged') item.charged += e.amount;
          if (e.type === 'late_fee_paid') item.paid += e.amount;
          lateFeesByMonthMap.set(e.effectiveMonth, item);
        }
      }
    }
    const lateFees = Array.from(lateFeesByMonthMap.values())
      .filter((x) => x.charged > 0 || x.paid > 0)
      .map((x) => ({
        month: x.month,
        charged: x.charged,
        paid: x.paid,
        pending: Math.max(0, x.charged - x.paid),
        status: x.charged - x.paid > 0 ? 'Pending' : 'Paid',
      }))
      .sort((a, b) => b.month - a.month);

    const unpaidFeesByMonth: Record<number, number> = {};
    for (const lf of lateFees) {
      if (lf.pending > 0) unpaidFeesByMonth[lf.month] = lf.pending;
    }

    const myLoans = state.loans
      .filter((l) => l.membershipId === membershipId)
      .map((l) => ({
        id: l.id,
        principal: l.principal,
        disbursedOn: l.disbursedOn,
        disbursedMonth: l.disbursedMonth,
        status: l.status,
        approvedByName: l.approvedByName,
        disbursementReceiptUrl: l.disbursementReceiptPath
          ? createSignedReceiptUrl(l.disbursementReceiptPath, session.profileId)
          : null,
        schedule: l.schedule,
      }));

    const borrowing = membershipId
      ? getMemberBorrowingInfo(state, membershipId)
      : { maxLimit: 0, principalOwed: 0, availableLimit: 0, remainingExpectedSavings: 0 };

    const savingsByMonth = myClosed?.savingsByMonth ?? {};
    const statusLine = computeMemberStatusLine({
      savingsByMonth,
      pendingMonths,
      monthlyCommitment: session.monthlyCommitment,
      currentMonth: state.currentMonth,
      todayIso: state.todayIso,
      settings: state.fiscalYear.settings,
      fiscalYearStatus: state.fiscalYear.status,
    });

    const suggestedDeposit = membershipId
      ? suggestDepositAllocation({
          membershipId,
          monthlyCommitment: session.monthlyCommitment,
          savingsByMonth,
          unpaidFeesByMonth,
          activeLoans: myLoans
            .filter((l) => l.status === 'active' && l.schedule.totalOwed > 0)
            .map((l) => ({
              loanId: l.id,
              totalOwed: l.schedule.totalOwed,
              interestOwed: l.schedule.interestOwed,
              principalOwed: l.schedule.principalOwed,
            })),
          paidOnDate: state.todayIso,
          currentMonth: state.currentMonth,
          settings: state.fiscalYear.settings,
        })
      : null;

    const commitmentLocked = (myClosed?.savingsTotal ?? 0) > 0 || state.fiscalYear.status === 'closed';
    const rejectedDeposits = deposits.filter(
      (d) => d.status === 'rejected' && d.submittedBy === session.profileId,
    );

    const groupTotals = scoped.groupTotals
      ? {
          totalSavings: Number(scoped.groupTotals.total_savings),
          totalShares: state.closedToday.totalShareMonths,
          poolTotal: state.closedToday.poolA + state.closedToday.poolB,
          activeMemberCount: Number(scoped.groupTotals.active_member_count),
        }
      : {
          totalSavings: 0,
          totalShares: 0,
          poolTotal: 0,
          activeMemberCount: 0,
        };

    return NextResponse.json({
      session,
      fiscalYear: state.fiscalYear,
      todayIso: state.todayIso,
      currentMonth: state.currentMonth,
      statusLine,
      commitmentLocked,
      closedToday: myClosed
        ? {
            savingsTotal: myClosed.savingsTotal,
            savingsByMonth: myClosed.savingsByMonth,
            principalOwed: myClosed.principalOwed,
            interestOwed: myClosed.interestOwed,
            loanTotalOwed: myClosed.loanTotalOwed,
            feesOwed: myClosed.feesOwed,
            totalOwed: myClosed.loanTotalOwed + myClosed.feesOwed,
            shareMonths: myClosed.shareMonths,
            poolSharePct: myClosed.poolSharePct,
            poolAShare: myClosed.poolAShareRounded,
            poolBShare: myClosed.poolBShareRounded,
            totalProfitsShare: myClosed.poolAShareRounded + myClosed.poolBShareRounded,
            payoutExact: myClosed.payoutExactWhole,
            payoutRounded: myClosed.payoutRounded,
            payoutSettled: myClosed.payoutSettled,
          }
        : null,
      projected: myProjected
        ? {
            savingsTotal: myProjected.savingsTotal,
            principalOwed: myProjected.principalOwed,
            interestOwed: myProjected.interestOwed,
            loanTotalOwed: myProjected.loanTotalOwed,
            feesOwed: myProjected.feesOwed,
            totalOwed: myProjected.loanTotalOwed + myProjected.feesOwed,
            shareMonths: myProjected.shareMonths,
            poolSharePct: myProjected.poolSharePct,
            poolAShare: myProjected.poolAShareRounded,
            poolBShare: myProjected.poolBShareRounded,
            totalProfitsShare: myProjected.poolAShareRounded + myProjected.poolBShareRounded,
            payoutExact: myProjected.payoutExactWhole,
            payoutRounded: myProjected.payoutRounded,
          }
        : null,
      receiptBySavingMonth,
      pendingSavingMonths: Array.from(pendingMonths),
      lateFees,
      unpaidFeesByMonth,
      loans: myLoans,
      loanRequests: scoped.loanRequests.map((r) => ({
        id: r.id,
        amount: Number(r.amount),
        status: r.status,
        declineReason: r.decline_reason,
        createdAt: new Date(r.created_at).toISOString(),
      })),
      borrowing,
      deposits,
      rejectedDeposits,
      suggestedDeposit,
      memberPicker: scoped.memberNames.map((m) => ({
        membershipId: m.membership_id as string,
        profileId: m.profile_id as string,
        fullName: m.full_name as string,
      })),
      groupTotals,
      notifications: scoped.notifications.map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        body: n.body,
        readAt: n.read_at ? new Date(n.read_at).toISOString() : null,
        createdAt: new Date(n.created_at).toISOString(),
      })),
      auditLog: scoped.auditLog.map((a) => ({
        id: a.id,
        action: a.action,
        entity: a.entity,
        at: new Date(a.at).toISOString(),
      })),
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    return NextResponse.json({ error: 'Could not load your account.' }, { status: 500 });
  }
}
