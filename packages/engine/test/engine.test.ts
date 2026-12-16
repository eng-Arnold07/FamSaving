import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FISCAL_YEAR_SETTINGS,
  addRational,
  assertWholeUgx,
  computeBorrowingLimit,
  computeCashCheck,
  computeGroupSummary,
  computeLateFee,
  computeLoanSchedule,
  computeMonthlyLoanInterest,
  computeProjectedYearEnd,
  daysInMonth,
  divRational,
  estimateLoanCost,
  formatDayMonth,
  formatOwedUgx,
  formatShortDate,
  formatUgx,
  formatUgxNumber,
  getMonthDeadlineDate,
  getMonthName,
  getMonthShortName,
  isPaymentLate,
  mulRational,
  rational,
  rationalToNumber,
  roundHalfUpToInt,
  roundToNearestUnit,
  splitRepayment,
  subRational,
  suggestDepositAllocation,
  validateAllocationLines,
  type FiscalYearSettings,
  type LedgerEntry,
  type LoanRecord,
  type MemberRecord,
} from '../src/index.js';

const S2027: FiscalYearSettings = {
  ...DEFAULT_FISCAL_YEAR_SETTINGS,
  year: 2027,
};

describe('rational arithmetic', () => {
  it('normalizes signs, gcd, bigint inputs, and handles errors', () => {
    expect(rational(6, -9)).toEqual({ num: -2n, den: 3n });
    expect(rational(0, 5)).toEqual({ num: 0n, den: 1n });
    expect(rational(4n, 8n)).toEqual({ num: 1n, den: 2n });
    expect(addRational(rational(1, 3), rational(1, 6))).toEqual({ num: 1n, den: 2n });
    expect(subRational(rational(1, 2), rational(1, 3))).toEqual({ num: 1n, den: 6n });
    expect(mulRational(rational(2, 3), rational(3, 5))).toEqual({ num: 2n, den: 5n });
    expect(divRational(rational(2, 3), rational(4, 5))).toEqual({ num: 5n, den: 6n });
    expect(rationalToNumber(rational(3, 2))).toBe(1.5);

    expect(() => assertWholeUgx(12.5, 'x')).toThrow();
    expect(() => rational(1.5, 2)).toThrow();
    expect(() => rational(1, 2.5)).toThrow();
    expect(() => rational(1, 0)).toThrow();
    expect(() => divRational(rational(1, 2), rational(0, 1))).toThrow();
    expect(() => roundToNearestUnit(rational(100, 1), 0)).toThrow();
  });

  it('rounds positive and negative rationals half away from zero', () => {
    expect(roundHalfUpToInt(rational(5, 2))).toBe(3);
    expect(roundHalfUpToInt(rational(4, 2))).toBe(2);
    expect(roundHalfUpToInt(rational(-5, 2))).toBe(-3);
    expect(roundHalfUpToInt(rational(-3, 4))).toBe(-1);
    expect(roundHalfUpToInt(rational(-1, 4))).toBe(0);
    expect(roundToNearestUnit(rational(272_950, 1), 100)).toBe(273_000);
    expect(roundToNearestUnit(rational(-150, 1), 100)).toBe(-200);
  });
});

describe('formatting and date helpers', () => {
  it('formats UGX, owed amounts, dates, and deadlines accurately', () => {
    expect(formatUgxNumber(1_100_000)).toBe('1,100,000');
    expect(formatUgxNumber(-5000)).toBe('−5,000');
    expect(formatUgx(1_100_000)).toBe('UGX 1,100,000');
    expect(formatUgx(-5000)).toBe('−UGX 5,000');
    expect(formatOwedUgx(915_000)).toBe('−915,000 owed');
    expect(formatOwedUgx(-915_000)).toBe('−915,000 owed');

    expect(getMonthName(3)).toBe('March');
    expect(getMonthShortName(11)).toBe('Nov');
    expect(() => getMonthName(0)).toThrow();
    expect(() => getMonthShortName(13)).toThrow();

    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2027, 2)).toBe(28);
    expect(() => daysInMonth(2027, 13)).toThrow();

    expect(getMonthDeadlineDate(2027, 2, 0)).toBe('2027-02-28');
    expect(getMonthDeadlineDate(2027, 2, 31)).toBe('2027-02-28');
    expect(getMonthDeadlineDate(2027, 3, 25)).toBe('2027-03-25');
    expect(isPaymentLate('2027-03-31', 2027, 3, 0)).toBe(false);
    expect(isPaymentLate('2027-04-01', 2027, 3, 0)).toBe(true);

    expect(formatShortDate('2027-03-31')).toBe('31 Mar 2027');
    expect(formatDayMonth('2027-03-05')).toBe('5 Mar');
    expect(() => formatShortDate('31-03-2027')).toThrow();
    expect(() => formatDayMonth('bad')).toThrow();
  });
});

describe('loans engine', () => {
  it('computes monthly interest, splits repayments, handles Dec repayment & validation errors', () => {
    expect(computeMonthlyLoanInterest(0, 200)).toBe(0);
    expect(computeMonthlyLoanInterest(1_000_000, 200)).toBe(20_000);

    expect(splitRepayment(50_000, 20_000, 1_000_000)).toEqual({ interestPaid: 20_000, principalPaid: 30_000 });
    expect(() => splitRepayment(0, 10_000, 100_000)).toThrow();
    expect(() => splitRepayment(200_000, 10_000, 100_000)).toThrow();

    const loan: LoanRecord = {
      id: 'l1',
      membershipId: 'm1',
      principal: 500_000,
      disbursedMonth: 10,
      disbursedOn: '2027-10-05',
      status: 'active',
    };
    const sched = computeLoanSchedule(
      loan,
      [
        { month: 10, amount: 5_000 },
        { month: 10, amount: 5_000 },
        { month: 12, amount: 510_000 },
      ],
      S2027,
      12,
    );
    expect(sched.totalInterestCharged).toBe(20_000); // Oct 10k, Nov 10k, Dec 0
    expect(sched.totalOwed).toBe(0);
    expect(sched.months[2].interestCharged).toBe(0);

    // Default throughMonth = 12
    const defaultSched = computeLoanSchedule(loan, [], S2027);
    expect(defaultSched.months).toHaveLength(3);

    // Error branches
    expect(() => computeLoanSchedule({ ...loan, principal: 0 }, [], S2027)).toThrow();
    expect(() => computeLoanSchedule({ ...loan, disbursedMonth: 0 }, [], S2027)).toThrow();
    expect(() => computeLoanSchedule(loan, [], S2027, 13)).toThrow();
    expect(() => computeLoanSchedule(loan, [{ month: 10, amount: 0 }], S2027)).toThrow();
    expect(() => computeLoanSchedule(loan, [{ month: 9, amount: 10_000 }], S2027)).toThrow();
  });

  it('estimates loan cost and computes borrowing limits', () => {
    expect(estimateLoanCost(0, 6, S2027)).toEqual({
      monthlyInterest: 0,
      monthsUntilNov: 0,
      totalInterestIfUnpaidUntilNov: 0,
    });
    expect(estimateLoanCost(1_000_000, 6, S2027)).toEqual({
      monthlyInterest: 20_000,
      monthsUntilNov: 6,
      totalInterestIfUnpaidUntilNov: 120_000,
    });
    expect(estimateLoanCost(1_000_000, 12, S2027)).toEqual({
      monthlyInterest: 20_000,
      monthsUntilNov: 0,
      totalInterestIfUnpaidUntilNov: 0,
    });

    expect(computeBorrowingLimit({ monthlyCommitment: 100_000 }, 240_000, 300_000, S2027)).toEqual({
      maxLimit: 1_000_000,
      principalOwed: 240_000,
      availableLimit: 760_000,
      remainingExpectedSavings: 800_000,
    });
  });
});

describe('group summary, reversals, projections, and cash check', () => {
  const members: MemberRecord[] = [
    { membershipId: 'm1', name: 'Alice', monthlyCommitment: 100_000, status: 'active', joinedMonth: 1, leftMonth: null },
    { membershipId: 'm2', name: 'Bob', monthlyCommitment: 200_000, status: 'left', joinedMonth: 1, leftMonth: 3 },
  ];

  it('handles late fees, empty ledger, reversals, payouts, and error guards', () => {
    expect(computeLateFee(0, S2027)).toBe(0);
    expect(computeLateFee(100_000, S2027)).toBe(5_000);
    expect(computeLateFee(50_000, S2027)).toBe(2_500);

    // Empty ledger (0 total shares)
    const emptySummary = computeGroupSummary(members, [], S2027);
    expect(emptySummary.totalShareMonths).toBe(0);
    expect(emptySummary.members[0].poolAShareRounded).toBe(0);

    // Split receipt: 105,000 = 100,000 saving + 5,000 late fee, then reversal removes share-month
    const ledger: LedgerEntry[] = [
      { id: '1', membershipId: 'm1', type: 'saving', amount: 100_000, effectiveMonth: 1, sourceType: 'deposit', sourceId: 'd1', reversesEntryId: null },
      { id: '2', membershipId: 'm1', type: 'late_fee_charged', amount: 5_000, effectiveMonth: 1, sourceType: 'deposit', sourceId: 'd1', reversesEntryId: null },
      { id: '3', membershipId: 'm1', type: 'late_fee_paid', amount: 5_000, effectiveMonth: 1, sourceType: 'deposit', sourceId: 'd1', reversesEntryId: null },
      { id: '4', membershipId: 'm1', type: 'payout', amount: 50_000, effectiveMonth: 12, sourceType: 'payout', sourceId: 'p1', reversesEntryId: null },
    ];
    const beforeRev = computeGroupSummary(members, ledger, S2027);
    expect(beforeRev.members[0].shareMonths).toBe(1);
    expect(beforeRev.members[0].payoutSettled).toBe(50_000);

    const afterRev = computeGroupSummary(
      members,
      [
        ...ledger,
        { id: '5', membershipId: 'm1', type: 'saving', amount: -100_000, effectiveMonth: 1, sourceType: 'reversal', sourceId: null, reversesEntryId: '1' },
      ],
      S2027,
    );
    expect(afterRev.members[0].shareMonths).toBe(0);

    // Guard missing/unknown membershipId
    expect(() =>
      computeGroupSummary(
        members,
        [{ id: 'bad1', membershipId: null, type: 'saving', amount: 100_000, effectiveMonth: 1, sourceType: 'd', sourceId: null, reversesEntryId: null }],
        S2027,
      ),
    ).toThrow();
    expect(() =>
      computeGroupSummary(
        members,
        [{ id: 'bad2', membershipId: 'missing', type: 'saving', amount: 100_000, effectiveMonth: 1, sourceType: 'd', sourceId: null, reversesEntryId: null }],
        S2027,
      ),
    ).toThrow();
  });

  it('computes projected year-end figures and cash check across all entry types', () => {
    const ledger: LedgerEntry[] = [
      { id: '1', membershipId: 'm1', type: 'saving', amount: 100_000, effectiveMonth: 1, sourceType: 'deposit', sourceId: 'd1', reversesEntryId: null },
      { id: '2', membershipId: 'm1', type: 'saving', amount: 100_000, effectiveMonth: 2, sourceType: 'deposit', sourceId: 'd2', reversesEntryId: null },
      { id: '3', membershipId: 'm1', type: 'loan_disbursed', amount: 500_000, effectiveMonth: 2, sourceType: 'loan', sourceId: 'loan1', reversesEntryId: null },
      { id: '4', membershipId: 'm1', type: 'loan_interest_charged', amount: 10_000, effectiveMonth: 2, sourceType: 'loan', sourceId: 'loan1', reversesEntryId: null },
      { id: '5', membershipId: 'm1', type: 'loan_repayment_principal', amount: 100_000, effectiveMonth: 2, sourceType: 'deposit', sourceId: 'loan1', reversesEntryId: null },
      { id: '6', membershipId: 'm1', type: 'loan_repayment_interest', amount: 10_000, effectiveMonth: 2, sourceType: 'deposit', sourceId: 'loan1', reversesEntryId: null },
      { id: '7', membershipId: null, type: 'unit_trust_interest', amount: 20_000, effectiveMonth: 2, sourceType: 'ut', sourceId: 'ut1', reversesEntryId: null },
      { id: '8', membershipId: null, type: 'group_expense', amount: 5_000, effectiveMonth: 2, sourceType: 'exp', sourceId: 'exp1', reversesEntryId: null },
      { id: '9', membershipId: 'm1', type: 'payout', amount: 0, effectiveMonth: 12, sourceType: 'payout', sourceId: null, reversesEntryId: null },
    ];
    const loans: LoanRecord[] = [
      { id: 'loan1', membershipId: 'm1', principal: 500_000, disbursedMonth: 2, disbursedOn: '2027-02-05', status: 'active' },
      { id: 'loan2', membershipId: 'm1', principal: 100_000, disbursedMonth: 1, disbursedOn: '2027-01-05', status: 'repaid' },
      { id: 'loan3', membershipId: 'm1', principal: 100_000, disbursedMonth: 1, disbursedOn: '2027-01-05', status: 'active' },
    ];
    // Give loan3 full principal repayment via ledger (placed before disbursement to test out-of-order safety)
    const ledgerWithZeroLoan: LedgerEntry[] = [
      { id: '11', membershipId: 'm1', type: 'loan_repayment_principal', amount: 100_000, effectiveMonth: 1, sourceType: 'deposit', sourceId: 'loan3', reversesEntryId: null },
      ...ledger,
      { id: '10', membershipId: 'm1', type: 'loan_disbursed', amount: 100_000, effectiveMonth: 1, sourceType: 'loan', sourceId: 'loan3', reversesEntryId: null },
      // Add an unposted active loan (no ledger disbursement yet) to exercise fallback to loan.principal
    ];
    const loansWithUnposted: LoanRecord[] = [
      ...loans,
      { id: 'loan4', membershipId: 'm1', principal: 200_000, disbursedMonth: 3, disbursedOn: '2027-03-01', status: 'active' },
    ];

    const proj = computeProjectedYearEnd(members, ledgerWithZeroLoan, loansWithUnposted, S2027, 2);
    // Alice saves 100K/mo for months 1..11 = 1,100,000; Bob is 'left' so adds 0
    expect(proj.members[0].savingsTotal).toBe(1_100_000);
    expect(proj.members[1].savingsTotal).toBe(0);
    // Unit trust projected: 20,000 over 2 months => 10,000/mo * 10 remaining = +100,000 => 120,000 total
    expect(proj.totalUnitTrustInterest).toBe(120_000);

    // December projection (remainingMonths = 0) and error branch
    const projDec = computeProjectedYearEnd(members, ledger, [], S2027, 12);
    expect(projDec.totalUnitTrustInterest).toBe(20_000);
    expect(() => computeProjectedYearEnd(members, ledger, [], S2027, 0)).toThrow();

    // Cash check with null statement balance and non-null statement balance
    const cashNull = computeCashCheck(ledger, null);
    expect(cashNull.expectedBalance).toBe(200_000 + 100_000 + 10_000 + 20_000 - 500_000 - 5_000);
    expect(cashNull.difference).toBeNull();
    const cashDiff = computeCashCheck(ledger, -170_000);
    expect(cashDiff.difference).toBe(5_000);
  });
});

describe('smart deposit allocation and validation', () => {
  it('prefills oldest unpaid month + late fee when late, or pending fee/loan/Dec when caught up', () => {
    // Late payment for March
    const lateSuggestion = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000, 2: 100_000 },
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-04-02',
      currentMonth: 4,
      settings: S2027,
    });
    expect(lateSuggestion.suggestedTotal).toBe(105_000);
    expect(lateSuggestion.includesLateFee).toBe(true);
    expect(lateSuggestion.lines).toHaveLength(2);

    // On-time payment for March
    const onTime = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000, 2: 100_000 },
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-03-20',
      currentMonth: 3,
      settings: S2027,
    });
    expect(onTime.suggestedTotal).toBe(100_000);
    expect(onTime.includesLateFee).toBe(false);

    const allPaid: Record<number, number> = {};
    for (let m = 1; m <= 11; m++) allPaid[m] = 100_000;

    // Caught up with pending fee
    const feeOnly = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: allPaid,
      unpaidFeesByMonth: { 4: 5_000, 2: 5_000 },
      activeLoans: [],
      paidOnDate: '2027-11-10',
      currentMonth: 11,
      settings: S2027,
    });
    expect(feeOnly.suggestedTotal).toBe(5_000);
    expect(feeOnly.lines[0].forMonth).toBe(2);

    // Caught up with active loan
    const loanOnly = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: allPaid,
      unpaidFeesByMonth: {},
      activeLoans: [{ loanId: 'l1', totalOwed: 80_000, interestOwed: 10_000, principalOwed: 70_000 }],
      paidOnDate: '2027-11-10',
      currentMonth: 11,
      settings: S2027,
    });
    expect(loanOnly.suggestedTotal).toBe(80_000);
    expect(loanOnly.lines[0].type).toBe('loan_repayment');

    // Caught up completely -> December saving
    const decOnly = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: allPaid,
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-12-05',
      currentMonth: 12,
      settings: S2027,
    });
    expect(decOnly.lines[0].forMonth).toBe(12);
  });

  it('auto-splits custom amounts across due months, late fees, active loans, future months, and Dec', () => {
    // Zero override
    const zero = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: {},
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-03-05',
      currentMonth: 3,
      settings: S2027,
      totalAmountOverride: 0,
    });
    expect(zero.lines).toEqual([]);

    // Zero override when all months paid (primarySavingMonth === null)
    const allPaid: Record<number, number> = {};
    for (let m = 1; m <= 11; m++) allPaid[m] = 100_000;
    const zeroAllPaid = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: allPaid,
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-12-05',
      currentMonth: 12,
      settings: S2027,
      totalAmountOverride: 0,
    });
    expect(zeroAllPaid.primarySavingMonth).toBeNull();

    // Large amount covering due late months + existing fee + active loan + future months + December excess
    const huge = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000 },
      unpaidFeesByMonth: { 1: 5_000 },
      activeLoans: [
        { loanId: 'l0', totalOwed: 0, interestOwed: 0, principalOwed: 0 },
        { loanId: 'l1', totalOwed: 150_000, interestOwed: 20_000, principalOwed: 130_000 },
      ],
      paidOnDate: '2027-04-05',
      currentMonth: 4,
      settings: S2027,
      totalAmountOverride: 1_300_000,
    });
    expect(huge.lines.reduce((s, l) => s + l.amount, 0)).toBe(1_300_000);
    expect(huge.lines.some((l) => l.type === 'loan_repayment' && l.amount === 150_000)).toBe(true);
    expect(huge.lines.some((l) => l.type === 'saving' && l.forMonth === 12)).toBe(true);
    expect(huge.includesLateFee).toBe(true);

    // Exact partial payment covering only due saving, no late fee left over
    const exactSaving = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000 },
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-04-05',
      currentMonth: 4,
      settings: S2027,
      totalAmountOverride: 100_000,
    });
    expect(exactSaving.lines).toHaveLength(1);

    // Prepayment across future months when no active loan (and late fee = 0 setting branch)
    const prepay = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000, 2: 100_000 },
      unpaidFeesByMonth: { 1: 5_000, 2: 5_000 },
      activeLoans: [],
      paidOnDate: '2027-02-15',
      currentMonth: 2,
      settings: { ...S2027, lateFeePerShare: 0 },
      totalAmountOverride: 210_000,
    });
    expect(prepay.lines.reduce((s, l) => s + l.amount, 0)).toBe(210_000);
    expect(prepay.primarySavingMonth).toBe(3);

    // Late due month with zero lateFeePerShare + overpayment flowing into December only
    const zeroFeeLate = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000 },
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-03-10',
      currentMonth: 2,
      settings: { ...S2027, lateFeePerShare: 0 },
      totalAmountOverride: 150_000,
    });
    expect(zeroFeeLate.includesLateFee).toBe(false);

    // All Jan-Nov paid, excess goes directly to month 12
    const decOverflow = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: allPaid,
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-11-10',
      currentMonth: 11,
      settings: S2027,
      totalAmountOverride: 50_000,
    });
    expect(decOverflow.primarySavingMonth).toBe(12);

    // Future months filled after loan when due months were already paid
    const afterLoanFuture = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000, 2: 100_000 },
      unpaidFeesByMonth: {},
      activeLoans: [{ loanId: 'l1', totalOwed: 50_000, interestOwed: 0, principalOwed: 50_000 }],
      paidOnDate: '2027-02-15',
      currentMonth: 2,
      settings: S2027,
      totalAmountOverride: 150_000,
    });
    expect(afterLoanFuture.primarySavingMonth).toBe(3);

    // Prepayment hitting Step E skip-already-included branch (when no active loans and huge amount covers all future months + Dec)
    const noLoanHuge = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000 },
      unpaidFeesByMonth: {},
      activeLoans: [],
      paidOnDate: '2027-01-15',
      currentMonth: 1,
      settings: S2027,
      totalAmountOverride: 1_200_000,
    });
    expect(noLoanHuge.lines.some((l) => l.forMonth === 12)).toBe(true);

    // Break out of existing fees loop when remaining hits 0
    const feesExhaust = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: allPaid,
      unpaidFeesByMonth: { 1: 5_000, 2: 5_000 },
      activeLoans: [{ loanId: 'l1', totalOwed: 50_000, interestOwed: 0, principalOwed: 50_000 }],
      paidOnDate: '2027-11-15',
      currentMonth: 11,
      settings: S2027,
      totalAmountOverride: 5_000,
    });
    expect(feesExhaust.lines).toHaveLength(1);

    // Break out of Step C / Step E when remaining hits 0 midway through future months
    const stopMidFuture = suggestDepositAllocation({
      membershipId: 'm1',
      monthlyCommitment: 100_000,
      savingsByMonth: { 1: 100_000 },
      unpaidFeesByMonth: {},
      activeLoans: [{ loanId: 'l1', totalOwed: 50_000, interestOwed: 0, principalOwed: 50_000 }],
      paidOnDate: '2027-01-15',
      currentMonth: 1,
      settings: S2027,
      totalAmountOverride: 150_000,
    });
    expect(stopMidFuture.lines).toHaveLength(2);
  });

  it('validates allocation lines with exact UX messages', () => {
    expect(validateAllocationLines(0, []).error).toBe('Enter the amount on the receipt.');
    expect(validateAllocationLines(100_000, []).error).toBe(
      'Add at least one line for where the money goes.',
    );
    expect(
      validateAllocationLines(100_000, [
        { beneficiaryMembershipId: 'm1', type: 'saving', amount: 0, forMonth: 1, loanId: null, note: null },
      ]).error,
    ).toBe('Each line needs a whole UGX amount.');
    expect(
      validateAllocationLines(100_000, [
        { beneficiaryMembershipId: 'm1', type: 'saving', amount: 100_000, forMonth: null, loanId: null, note: null },
      ]).error,
    ).toBe('Pick a month for each saving line.');
    expect(
      validateAllocationLines(5_000, [
        { beneficiaryMembershipId: 'm1', type: 'late_fee', amount: 5_000, forMonth: null, loanId: null, note: null },
      ]).error,
    ).toBe('Pick a month for each late fee.');
    expect(
      validateAllocationLines(50_000, [
        { beneficiaryMembershipId: 'm1', type: 'loan_repayment', amount: 50_000, forMonth: 3, loanId: null, note: null },
      ]).error,
    ).toBe('Pick which loan this repayment is for.');
    expect(
      validateAllocationLines(10_000, [
        { beneficiaryMembershipId: 'm1', type: 'other', amount: 10_000, forMonth: null, loanId: null, note: '   ' },
      ]).error,
    ).toBe('Add a short note for the other line.');
    expect(
      validateAllocationLines(105_000, [
        { beneficiaryMembershipId: 'm1', type: 'saving', amount: 100_000, forMonth: 3, loanId: null, note: null },
      ]).error,
    ).toBe('The lines add to 100,000. The receipt says 105,000.');
    expect(
      validateAllocationLines(105_000, [
        { beneficiaryMembershipId: 'm1', type: 'saving', amount: 100_000, forMonth: 3, loanId: null, note: null },
        { beneficiaryMembershipId: 'm1', type: 'late_fee', amount: 5_000, forMonth: 3, loanId: null, note: null },
      ]),
    ).toEqual({ valid: true, sum: 105_000, error: null });
  });
});
