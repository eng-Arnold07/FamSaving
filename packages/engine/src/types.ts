export interface Rational {
  readonly num: bigint;
  readonly den: bigint;
}

export interface FiscalYearSettings {
  year: number;
  shareUnit: number; // default 100_000 UGX
  minCommitment: number; // default 100_000 UGX
  savingMonths: number; // default 11 (Jan-Nov)
  deadlineDay: number; // 0 = last day of month; 1-31 = specific day of month
  lateFeePerShare: number; // default 5_000 UGX
  loanRateMonthlyBps: number; // basis points: 200 = 2.00%
  loanLimitMultiplier: number; // default 10
  roundingUnit: number; // default 100 UGX
  carryNegativeBalance: boolean; // default false (settle in December)
}

export const DEFAULT_FISCAL_YEAR_SETTINGS: Omit<FiscalYearSettings, 'year'> = {
  shareUnit: 100_000,
  minCommitment: 100_000,
  savingMonths: 11,
  deadlineDay: 0,
  lateFeePerShare: 5_000,
  loanRateMonthlyBps: 200,
  loanLimitMultiplier: 10,
  roundingUnit: 100,
  carryNegativeBalance: false,
};

export type MemberStatus = 'pending' | 'active' | 'left';
export type MemberRole = 'member' | 'treasurer';

export interface MemberRecord {
  membershipId: string;
  name: string;
  monthlyCommitment: number;
  status: MemberStatus;
  joinedMonth: number; // 1..12
  leftMonth: number | null; // 1..12 when status === 'left'
}

export type LedgerEntryType =
  | 'saving'
  | 'late_fee_charged'
  | 'late_fee_paid'
  | 'loan_disbursed'
  | 'loan_interest_charged'
  | 'loan_repayment_interest'
  | 'loan_repayment_principal'
  | 'unit_trust_interest'
  | 'group_expense'
  | 'payout';

export interface LedgerEntry {
  id: string;
  membershipId: string | null;
  type: LedgerEntryType;
  amount: number; // signed whole UGX
  effectiveMonth: number; // 1..12
  sourceType: string;
  sourceId: string | null;
  reversesEntryId: string | null;
}

export interface LoanRecord {
  id: string;
  membershipId: string;
  principal: number;
  disbursedMonth: number; // 1..12
  disbursedOn: string; // YYYY-MM-DD
  status: 'active' | 'repaid';
}

export interface LoanRepaymentEvent {
  month: number; // 1..12
  amount: number; // positive whole UGX
}

export interface LoanScheduleMonth {
  month: number;
  openingPrincipal: number;
  disbursement: number;
  interestCharged: number;
  repaymentTotal: number;
  interestPaid: number;
  principalPaid: number;
  closingPrincipal: number;
  closingInterestOwed: number;
  closingTotalOwed: number;
}

export interface LoanScheduleResult {
  loanId: string;
  membershipId: string;
  principal: number;
  disbursedMonth: number;
  months: LoanScheduleMonth[];
  totalInterestCharged: number;
  totalInterestPaid: number;
  totalPrincipalPaid: number;
  principalOwed: number;
  interestOwed: number;
  totalOwed: number;
}

export interface MemberYearSummary {
  membershipId: string;
  name: string;
  monthlyCommitment: number;
  status: MemberStatus;
  savingsByMonth: Record<number, number>;
  savingsJanNov: number;
  savingsDecember: number;
  savingsTotal: number;
  shareMonthsRational: Rational;
  shareMonths: number;
  poolSharePct: number;
  principalOwed: number;
  interestCharged: number;
  interestPaid: number;
  interestOwed: number;
  loanTotalOwed: number;
  feesCharged: number;
  feesPaid: number;
  feesOwed: number;
  poolAShareExact: Rational;
  poolBShareExact: Rational;
  poolAShareRounded: number;
  poolBShareRounded: number;
  payoutExactRational: Rational;
  payoutExactWhole: number;
  payoutRounded: number;
  payoutSettled: number;
}

export interface GroupYearSummary {
  year: number;
  members: MemberYearSummary[];
  totalSavings: number;
  totalSavingsJanNov: number;
  totalSavingsDecember: number;
  totalPrincipalDisbursed: number;
  totalPrincipalOwed: number;
  totalLoanInterestCharged: number;
  totalLoanInterestPaid: number;
  totalLoanInterestOwed: number;
  totalLoanOwed: number;
  totalLateFeesCharged: number;
  totalLateFeesPaid: number;
  totalLateFeesOwed: number;
  totalUnitTrustInterest: number;
  totalGroupExpenses: number;
  poolA: number;
  poolB: number;
  totalShareMonthsRational: Rational;
  totalShareMonths: number;
  totalPoolAShareRoundedSum: number;
  totalPoolBShareRoundedSum: number;
  totalPayoutExact: number;
  totalPayoutRounded: number;
  roundingDifference: number;
  totalPayoutSettled: number;
}

export interface CashCheckResult {
  verifiedDepositsIn: number;
  unitTrustInterestIn: number;
  loansDisbursedOut: number;
  groupExpensesOut: number;
  payoutsOut: number;
  expectedBalance: number;
  statementBalance: number | null;
  difference: number | null;
}

export type DepositLineType = 'saving' | 'late_fee' | 'loan_repayment' | 'other';

export interface AllocationLine {
  beneficiaryMembershipId: string;
  type: DepositLineType;
  amount: number;
  forMonth: number | null;
  loanId: string | null;
  note: string | null;
}

export interface ActiveLoanSummary {
  loanId: string;
  totalOwed: number;
  interestOwed: number;
  principalOwed: number;
}

export interface AllocationSuggestionInput {
  membershipId: string;
  monthlyCommitment: number;
  savingsByMonth: Record<number, number>;
  unpaidFeesByMonth: Record<number, number>;
  activeLoans: ActiveLoanSummary[];
  paidOnDate: string; // YYYY-MM-DD
  currentMonth: number; // 1..12
  settings: FiscalYearSettings;
  totalAmountOverride?: number | null;
}

export interface AllocationSuggestion {
  suggestedTotal: number;
  lines: AllocationLine[];
  primarySavingMonth: number | null;
  includesLateFee: boolean;
  lateDeadlineDate: string | null;
}

export interface AllocationValidationResult {
  valid: boolean;
  sum: number;
  error: string | null;
}

export interface LoanCostEstimate {
  monthlyInterest: number;
  monthsUntilNov: number;
  totalInterestIfUnpaidUntilNov: number;
}

export interface BorrowingLimitResult {
  maxLimit: number;
  principalOwed: number;
  availableLimit: number;
  remainingExpectedSavings: number;
}
