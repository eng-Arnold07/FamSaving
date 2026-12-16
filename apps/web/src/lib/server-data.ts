import {
  computeBorrowingLimit,
  computeCashCheck,
  computeGroupSummary,
  computeLoanSchedule,
  computeProjectedYearEnd,
  getMonthDeadlineDate,
  type CashCheckResult,
  type FiscalYearSettings,
  type GroupYearSummary,
  type LedgerEntry,
  type LoanRecord,
  type LoanRepaymentEvent,
  type LoanScheduleResult,
  type MemberRecord,
} from '@famsaving/engine';
import { adminPool } from './db';
import { daysBetweenIso, getAppTodayIso, getEffectiveCurrentMonth } from './kampala';

export interface FiscalYearRow {
  id: string;
  groupId: string;
  year: number;
  status: 'open' | 'closing' | 'closed';
  settings: FiscalYearSettings;
  closedAt: string | null;
  closedByName: string | null;
  approvedByName: string | null;
  closedById: string | null;
  approvedById: string | null;
}

export interface ComputedYearState {
  fiscalYear: FiscalYearRow;
  currentMonth: number;
  todayIso: string;
  members: Array<MemberRecord & { profileId: string; role: 'member' | 'treasurer'; phone: string; email: string | null; nextOfKinName: string | null; nextOfKinPhone: string | null; promotionProposedBy: string | null }>;
  ledgerEntries: LedgerEntry[];
  loans: Array<LoanRecord & { disbursementReceiptPath: string | null; approvedByName: string | null; schedule: LoanScheduleResult }>;
  closedToday: GroupYearSummary;
  projectedYearEnd: GroupYearSummary;
  cashCheck: CashCheckResult;
  latestStatementBalance: number | null;
  latestStatementDate: string | null;
}

export async function loadFiscalYearState(fiscalYearId: string): Promise<ComputedYearState> {
  const fyRes = await adminPool.query(
    `SELECT fy.*, cp.full_name AS closed_by_name, ap.full_name AS approved_by_name
     FROM fiscal_years fy
     LEFT JOIN profiles cp ON cp.id = fy.closed_by
     LEFT JOIN profiles ap ON ap.id = fy.approved_by
     WHERE fy.id = $1`,
    [fiscalYearId],
  );
  if (fyRes.rows.length === 0) {
    throw new Error('Fiscal year not found');
  }
  const r = fyRes.rows[0];
  const settings: FiscalYearSettings = {
    year: Number(r.year),
    shareUnit: Number(r.share_unit),
    minCommitment: Number(r.min_commitment),
    savingMonths: Number(r.saving_months),
    deadlineDay: Number(r.deadline_day),
    lateFeePerShare: Number(r.late_fee_per_share),
    loanRateMonthlyBps: Number(r.loan_rate_monthly_bps),
    loanLimitMultiplier: Number(r.loan_limit_multiplier),
    roundingUnit: Number(r.rounding_unit),
    carryNegativeBalance: Boolean(r.carry_negative_balance),
  };

  const fiscalYear: FiscalYearRow = {
    id: r.id,
    groupId: r.group_id,
    year: Number(r.year),
    status: r.status,
    settings,
    closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
    closedByName: r.closed_by_name ?? null,
    approvedByName: r.approved_by_name ?? null,
    closedById: r.closed_by ?? null,
    approvedById: r.approved_by ?? null,
  };

  const [membersRes, ledgerRes, loansRes, utRes] = await Promise.all([
    adminPool.query(
      `SELECT m.id AS membership_id, m.profile_id, m.role, m.monthly_commitment, m.status,
              m.joined_month, m.left_month, m.promotion_proposed_by,
              p.full_name, p.phone, p.email, p.next_of_kin_name, p.next_of_kin_phone
       FROM memberships m
       JOIN profiles p ON p.id = m.profile_id
       WHERE m.fiscal_year_id = $1
       ORDER BY p.full_name ASC`,
      [fiscalYearId],
    ),
    adminPool.query(
      `SELECT id, membership_id, type, amount, effective_month, source_type, source_id, reverses_entry_id
       FROM ledger_entries
       WHERE fiscal_year_id = $1
       ORDER BY created_at ASC`,
      [fiscalYearId],
    ),
    adminPool.query(
      `SELECT l.id, l.membership_id, l.principal, l.disbursed_on::text AS disbursed_on,
              l.disbursement_receipt_path, l.status, ap.full_name AS approved_by_name
       FROM loans l
       LEFT JOIN profiles ap ON ap.id = l.approved_by
       WHERE l.fiscal_year_id = $1
       ORDER BY l.disbursed_on DESC`,
      [fiscalYearId],
    ),
    adminPool.query(
      `SELECT closing_balance, period_end::text AS period_end
       FROM unit_trust_statements
       WHERE fiscal_year_id = $1 AND closing_balance IS NOT NULL
       ORDER BY period_end DESC, created_at DESC
       LIMIT 1`,
      [fiscalYearId],
    ),
  ]);

  const members = membersRes.rows.map((m) => ({
    membershipId: m.membership_id as string,
    profileId: m.profile_id as string,
    name: m.full_name as string,
    role: m.role as 'member' | 'treasurer',
    phone: m.phone as string,
    email: (m.email as string | null) ?? null,
    nextOfKinName: (m.next_of_kin_name as string | null) ?? null,
    nextOfKinPhone: (m.next_of_kin_phone as string | null) ?? null,
    promotionProposedBy: (m.promotion_proposed_by as string | null) ?? null,
    monthlyCommitment: Number(m.monthly_commitment),
    status: m.status as 'pending' | 'active' | 'left',
    joinedMonth: Number(m.joined_month),
    leftMonth: m.left_month !== null ? Number(m.left_month) : null,
  }));

  const ledgerEntries: LedgerEntry[] = ledgerRes.rows.map((e) => ({
    id: e.id as string,
    membershipId: (e.membership_id as string | null) ?? null,
    type: e.type,
    amount: Number(e.amount),
    effectiveMonth: Number(e.effective_month),
    sourceType: e.source_type as string,
    sourceId: (e.source_id as string | null) ?? null,
    reversesEntryId: (e.reverses_entry_id as string | null) ?? null,
  }));

  const currentMonth = getEffectiveCurrentMonth(fiscalYear.year, fiscalYear.status);
  const todayIso = getAppTodayIso(fiscalYear.year);

  const loans = loansRes.rows.map((l) => {
    const disbursedOn = String(l.disbursed_on).slice(0, 10);
    const disbursedMonth = Number(disbursedOn.slice(5, 7));
    const loanRec: LoanRecord = {
      id: l.id as string,
      membershipId: l.membership_id as string,
      principal: Number(l.principal),
      disbursedMonth,
      disbursedOn,
      status: l.status as 'active' | 'repaid',
    };

    // Derive repayments from ledger entries for this loan
    const repByMonth = new Map<number, number>();
    for (const e of ledgerEntries) {
      if (
        e.sourceId === loanRec.id &&
        (e.type === 'loan_repayment_interest' || e.type === 'loan_repayment_principal')
      ) {
        repByMonth.set(e.effectiveMonth, (repByMonth.get(e.effectiveMonth) ?? 0) + e.amount);
      }
    }
    const repayments: LoanRepaymentEvent[] = Array.from(repByMonth.entries())
      .filter(([, amt]) => amt > 0)
      .map(([month, amount]) => ({ month, amount }))
      .sort((a, b) => a.month - b.month);

    const throughMonth = fiscalYear.status === 'closed' ? 11 : Math.max(disbursedMonth, currentMonth);
    const schedule = computeLoanSchedule(loanRec, repayments, settings, throughMonth);

    return {
      ...loanRec,
      disbursementReceiptPath: (l.disbursement_receipt_path as string | null) ?? null,
      approvedByName: (l.approved_by_name as string | null) ?? null,
      schedule,
    };
  });

  const closedToday = computeGroupSummary(members, ledgerEntries, settings);
  const projectedYearEnd =
    fiscalYear.status === 'closed'
      ? closedToday
      : computeProjectedYearEnd(members, ledgerEntries, loans, settings, currentMonth);

  const latestStatementBalance =
    utRes.rows.length > 0 ? Number(utRes.rows[0].closing_balance) : null;
  const latestStatementDate =
    utRes.rows.length > 0 ? String(utRes.rows[0].period_end).slice(0, 10) : null;
  const cashCheck = computeCashCheck(ledgerEntries, latestStatementBalance);

  return {
    fiscalYear,
    currentMonth,
    todayIso,
    members,
    ledgerEntries,
    loans,
    closedToday,
    projectedYearEnd,
    cashCheck,
    latestStatementBalance,
    latestStatementDate,
  };
}

export function computeMemberStatusLine(opts: {
  savingsByMonth: Record<number, number>;
  pendingMonths: Set<number>;
  monthlyCommitment: number;
  currentMonth: number;
  todayIso: string;
  settings: FiscalYearSettings;
  fiscalYearStatus: string;
}): { tone: 'ok' | 'late' | 'due'; text: string } {
  if (opts.fiscalYearStatus === 'closed') {
    return { tone: 'ok', text: `${opts.settings.year} is closed. Your final statement is ready.` };
  }

  const monthNames = [
    '',
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  // Check if any past month before currentMonth is unpaid and not pending
  for (let m = 1; m < Math.min(opts.currentMonth, opts.settings.savingMonths + 1); m++) {
    const saved = opts.savingsByMonth[m] ?? 0;
    if (saved < opts.monthlyCommitment && !opts.pendingMonths.has(m)) {
      return { tone: 'late', text: `${monthNames[m]} is late` };
    }
  }

  // Check current month if within Jan-Nov
  if (opts.currentMonth <= opts.settings.savingMonths) {
    const saved = opts.savingsByMonth[opts.currentMonth] ?? 0;
    if (saved < opts.monthlyCommitment) {
      if (opts.pendingMonths.has(opts.currentMonth)) {
        return { tone: 'due', text: `${monthNames[opts.currentMonth]}'s deposit is being checked` };
      }
      const deadline = getMonthDeadlineDate(
        opts.settings.year,
        opts.currentMonth,
        opts.settings.deadlineDay,
      );
      const daysLeft = daysBetweenIso(opts.todayIso, deadline);
      if (daysLeft < 0) {
        return { tone: 'late', text: `${monthNames[opts.currentMonth]} is late` };
      }
      if (daysLeft === 0) {
        return { tone: 'due', text: `${monthNames[opts.currentMonth]}'s saving is due today` };
      }
      if (daysLeft === 1) {
        return { tone: 'due', text: `${monthNames[opts.currentMonth]}'s saving is due tomorrow` };
      }
      return {
        tone: 'due',
        text: `${monthNames[opts.currentMonth]}'s saving is due in ${daysLeft} days`,
      };
    }
  }

  return { tone: 'ok', text: 'Up to date' };
}

export function getMemberBorrowingInfo(
  state: ComputedYearState,
  membershipId: string,
) {
  const member = state.members.find((m) => m.membershipId === membershipId);
  const summary = state.closedToday.members.find((m) => m.membershipId === membershipId);
  if (!member || !summary) {
    return {
      maxLimit: 0,
      principalOwed: 0,
      availableLimit: 0,
      remainingExpectedSavings: 0,
    };
  }
  return computeBorrowingLimit(
    member,
    summary.principalOwed,
    summary.savingsJanNov,
    state.fiscalYear.settings,
  );
}
