import { assertWholeUgx, rational, roundHalfUpToInt } from './rational.js';
import type {
  BorrowingLimitResult,
  FiscalYearSettings,
  LoanCostEstimate,
  LoanRecord,
  LoanRepaymentEvent,
  LoanScheduleMonth,
  LoanScheduleResult,
  MemberRecord,
} from './types.js';

export function computeMonthlyLoanInterest(
  principalBase: number,
  loanRateMonthlyBps: number,
): number {
  assertWholeUgx(principalBase, 'principalBase');
  assertWholeUgx(loanRateMonthlyBps, 'loanRateMonthlyBps');
  if (principalBase <= 0) {
    return 0;
  }
  return roundHalfUpToInt(rational(principalBase * loanRateMonthlyBps, 10_000));
}

export function splitRepayment(
  repaymentAmount: number,
  currentInterestOwed: number,
  currentPrincipalOwed: number,
): { interestPaid: number; principalPaid: number } {
  assertWholeUgx(repaymentAmount, 'repaymentAmount');
  assertWholeUgx(currentInterestOwed, 'currentInterestOwed');
  assertWholeUgx(currentPrincipalOwed, 'currentPrincipalOwed');
  if (repaymentAmount <= 0) {
    throw new Error('Repayment amount must be positive');
  }
  const totalOwed = currentInterestOwed + currentPrincipalOwed;
  if (repaymentAmount > totalOwed) {
    throw new Error(`Repayment (${repaymentAmount}) exceeds full loan balance (${totalOwed})`);
  }
  const interestPaid = Math.min(repaymentAmount, currentInterestOwed);
  const principalPaid = repaymentAmount - interestPaid;
  return { interestPaid, principalPaid };
}

/**
 * Recomputes a single loan's reducing-balance schedule per PRD rules:
 * - For each month t from disbursedMonth to min(throughMonth, savingMonths):
 *     I_t = round(r * (P_{t-1} + D_t))
 * - Interest stops after savingMonths (November); repayments in December still clear balances.
 * - Unpaid interest never compounds.
 * - Repayments clear interest first (including I_t), then principal.
 */
export function computeLoanSchedule(
  loan: LoanRecord,
  repayments: LoanRepaymentEvent[],
  settings: FiscalYearSettings,
  throughMonth: number = 12,
): LoanScheduleResult {
  assertWholeUgx(loan.principal, 'loan.principal');
  if (loan.principal <= 0) {
    throw new Error('Loan principal must be positive');
  }
  if (!Number.isInteger(loan.disbursedMonth) || loan.disbursedMonth < 1 || loan.disbursedMonth > 12) {
    throw new Error('Loan disbursedMonth must be between 1 and 12');
  }
  if (!Number.isInteger(throughMonth) || throughMonth < 1 || throughMonth > 12) {
    throw new Error('throughMonth must be between 1 and 12');
  }

  const repaymentsByMonth = new Map<number, number>();
  for (const rep of repayments) {
    assertWholeUgx(rep.amount, 'repayment.amount');
    if (rep.amount <= 0) {
      throw new Error('Repayment event amount must be positive');
    }
    if (rep.month < loan.disbursedMonth || rep.month > 12) {
      throw new Error('Repayment month cannot precede loan disbursement');
    }
    repaymentsByMonth.set(rep.month, (repaymentsByMonth.get(rep.month) ?? 0) + rep.amount);
  }

  const months: LoanScheduleMonth[] = [];
  let principal = 0;
  let interestOwed = 0;
  let totalInterestCharged = 0;
  let totalInterestPaid = 0;
  let totalPrincipalPaid = 0;

  for (let month = loan.disbursedMonth; month <= throughMonth; month++) {
    const openingPrincipal = principal;
    const disbursement = month === loan.disbursedMonth ? loan.principal : 0;
    const principalBase = openingPrincipal + disbursement;
    const interestCharged =
      month <= settings.savingMonths
        ? computeMonthlyLoanInterest(principalBase, settings.loanRateMonthlyBps)
        : 0;

    const interestBeforeRepayment = interestOwed + interestCharged;
    const repaymentTotal = repaymentsByMonth.get(month) ?? 0;

    let interestPaid = 0;
    let principalPaid = 0;
    if (repaymentTotal > 0) {
      const split = splitRepayment(repaymentTotal, interestBeforeRepayment, principalBase);
      interestPaid = split.interestPaid;
      principalPaid = split.principalPaid;
    }

    principal = principalBase - principalPaid;
    interestOwed = interestBeforeRepayment - interestPaid;
    totalInterestCharged += interestCharged;
    totalInterestPaid += interestPaid;
    totalPrincipalPaid += principalPaid;

    months.push({
      month,
      openingPrincipal,
      disbursement,
      interestCharged,
      repaymentTotal,
      interestPaid,
      principalPaid,
      closingPrincipal: principal,
      closingInterestOwed: interestOwed,
      closingTotalOwed: principal + interestOwed,
    });
  }

  return {
    loanId: loan.id,
    membershipId: loan.membershipId,
    principal: loan.principal,
    disbursedMonth: loan.disbursedMonth,
    months,
    totalInterestCharged,
    totalInterestPaid,
    totalPrincipalPaid,
    principalOwed: principal,
    interestOwed,
    totalOwed: principal + interestOwed,
  };
}

export function estimateLoanCost(
  amount: number,
  startMonth: number,
  settings: FiscalYearSettings,
): LoanCostEstimate {
  assertWholeUgx(amount, 'amount');
  if (amount <= 0) {
    return { monthlyInterest: 0, monthsUntilNov: 0, totalInterestIfUnpaidUntilNov: 0 };
  }
  const monthlyInterest = computeMonthlyLoanInterest(amount, settings.loanRateMonthlyBps);
  const monthsUntilNov =
    startMonth > settings.savingMonths ? 0 : settings.savingMonths - startMonth + 1;
  return {
    monthlyInterest,
    monthsUntilNov,
    totalInterestIfUnpaidUntilNov: monthlyInterest * monthsUntilNov,
  };
}

export function computeBorrowingLimit(
  member: Pick<MemberRecord, 'monthlyCommitment'>,
  principalOwed: number,
  savingsJanNovToDate: number,
  settings: FiscalYearSettings,
): BorrowingLimitResult {
  assertWholeUgx(member.monthlyCommitment, 'monthlyCommitment');
  assertWholeUgx(principalOwed, 'principalOwed');
  assertWholeUgx(savingsJanNovToDate, 'savingsJanNovToDate');

  const maxLimit = member.monthlyCommitment * settings.loanLimitMultiplier;
  const availableLimit = Math.max(0, maxLimit - principalOwed);
  const expectedAnnualSavings = member.monthlyCommitment * settings.savingMonths;
  const remainingExpectedSavings = Math.max(0, expectedAnnualSavings - savingsJanNovToDate);

  return {
    maxLimit,
    principalOwed,
    availableLimit,
    remainingExpectedSavings,
  };
}
