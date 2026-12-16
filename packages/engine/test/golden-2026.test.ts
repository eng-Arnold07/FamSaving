import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FISCAL_YEAR_SETTINGS,
  computeCashCheck,
  computeGroupSummary,
  computeLoanSchedule,
  type FiscalYearSettings,
  type LedgerEntry,
  type LoanRecord,
  type LoanRepaymentEvent,
  type MemberRecord,
} from '../src/index.js';

const SETTINGS_2026: FiscalYearSettings = {
  ...DEFAULT_FISCAL_YEAR_SETTINGS,
  year: 2026,
};

const MEMBERS_2026: MemberRecord[] = [
  { membershipId: 'arnold', name: 'Arnold', monthlyCommitment: 100_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'keren', name: 'Keren', monthlyCommitment: 300_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'joan', name: 'Joan', monthlyCommitment: 100_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'sam', name: 'Sam', monthlyCommitment: 200_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'ben', name: 'Ben', monthlyCommitment: 100_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'esther', name: 'Esther', monthlyCommitment: 200_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'catherine', name: 'Catherine', monthlyCommitment: 300_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'christine', name: 'Christine', monthlyCommitment: 100_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'enid', name: 'Enid', monthlyCommitment: 200_000, status: 'active', joinedMonth: 1, leftMonth: null },
  { membershipId: 'eric', name: 'Eric', monthlyCommitment: 200_000, status: 'active', joinedMonth: 1, leftMonth: null },
];

interface GoldenLoanSpec {
  loan: LoanRecord;
  repayments: LoanRepaymentEvent[];
  recordedInterest: number;
  expectedOwed: number;
  isKnownException?: boolean;
}

const LOANS_2026: GoldenLoanSpec[] = [
  {
    loan: { id: 'loan-arnold', membershipId: 'arnold', principal: 1_000_000, disbursedMonth: 6, disbursedOn: '2026-06-10', status: 'active' },
    repayments: [{ month: 11, amount: 205_000 }],
    recordedInterest: 120_000,
    expectedOwed: 915_000,
  },
  {
    loan: { id: 'loan-keren', membershipId: 'keren', principal: 2_000_000, disbursedMonth: 3, disbursedOn: '2026-03-12', status: 'active' },
    repayments: [{ month: 5, amount: 1_120_000 }],
    recordedInterest: 240_000,
    expectedOwed: 1_120_000,
  },
  {
    loan: { id: 'loan-joan', membershipId: 'joan', principal: 1_000_000, disbursedMonth: 7, disbursedOn: '2026-07-08', status: 'active' },
    repayments: [{ month: 11, amount: 100_000 }],
    recordedInterest: 100_000,
    expectedOwed: 1_000_000,
  },
  {
    loan: { id: 'loan-esther', membershipId: 'esther', principal: 1_000_000, disbursedMonth: 5, disbursedOn: '2026-05-15', status: 'active' },
    repayments: [{ month: 11, amount: 140_000 }],
    recordedInterest: 140_000,
    expectedOwed: 1_000_000,
  },
  {
    loan: { id: 'loan-catherine', membershipId: 'catherine', principal: 1_500_000, disbursedMonth: 2, disbursedOn: '2026-02-14', status: 'active' },
    repayments: [
      { month: 8, amount: 510_000 },
      { month: 9, amount: 324_000 },
      { month: 10, amount: 338_000 },
      { month: 11, amount: 306_000 },
    ],
    recordedInterest: 263_600,
    expectedOwed: 285_600,
  },
  {
    loan: { id: 'loan-christine', membershipId: 'christine', principal: 1_000_000, disbursedMonth: 2, disbursedOn: '2026-02-18', status: 'active' },
    repayments: [
      { month: 5, amount: 580_000 },
      { month: 9, amount: 400_000 },
      { month: 11, amount: 5_600 },
    ],
    recordedInterest: 125_600,
    expectedOwed: 140_000,
  },
  {
    loan: { id: 'loan-enid', membershipId: 'enid', principal: 1_000_000, disbursedMonth: 8, disbursedOn: '2026-08-05', status: 'active' },
    repayments: [],
    recordedInterest: 80_000,
    expectedOwed: 1_080_000,
  },
  {
    loan: { id: 'loan-eric', membershipId: 'eric', principal: 1_000_000, disbursedMonth: 4, disbursedOn: '2026-04-11', status: 'active' },
    repayments: [
      { month: 8, amount: 700_000 },
      { month: 11, amount: 14_000 },
    ],
    recordedInterest: 124_000,
    expectedOwed: 410_000,
  },
  {
    // Known workbook exception: Ben's 20 Aug loan recorded 40,000 interest (no Oct interest) vs 60,000 by reducing-balance rule
    loan: { id: 'loan-ben-2', membershipId: 'ben', principal: 1_000_000, disbursedMonth: 8, disbursedOn: '2026-08-20', status: 'repaid' },
    repayments: [{ month: 10, amount: 1_060_000 }],
    recordedInterest: 40_000,
    expectedOwed: 0,
    isKnownException: true,
  },
];

function build2026Ledger(): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  let seq = 1;
  const push = (entry: Omit<LedgerEntry, 'id'>) => {
    entries.push({ id: `e-${seq++}`, ...entry });
  };

  // Savings (Jan-Nov + Dec for Joan and Enid)
  const addMonthlySavings = (membershipId: string, months: number[], amount: number) => {
    for (const m of months) {
      push({ membershipId, type: 'saving', amount, effectiveMonth: m, sourceType: 'import', sourceId: null, reversesEntryId: null });
    }
  };

  addMonthlySavings('arnold', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 100_000);
  addMonthlySavings('keren', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 300_000);
  addMonthlySavings('joan', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 100_000); // 1,200,000 total, 11 share-months
  addMonthlySavings('sam', [1, 2, 3, 4, 5], 200_000); // 1,000,000 = 10 share-months
  addMonthlySavings('ben', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 100_000); // 1,000,000 = 10 share-months
  // Esther: 1,100,000 total (200K commitment, saved 100K/mo or 5x200K + 100K)
  addMonthlySavings('esther', [1, 2, 3, 4, 5], 200_000);
  addMonthlySavings('esther', [6], 100_000);
  // Catherine: 2,950,000 total (9x300K + 250K = 29.5 share-months)
  addMonthlySavings('catherine', [1, 2, 3, 4, 5, 6, 7, 8, 9], 300_000);
  addMonthlySavings('catherine', [10], 250_000);
  addMonthlySavings('christine', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 100_000);
  addMonthlySavings('enid', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 200_000); // 2,400,000 total, 22 share-months
  addMonthlySavings('eric', [1, 2], 200_000); // 400,000 = 4 share-months

  // Late fees: total charged = 297,500; paid = 100,000; owed = 197,500
  const lateFees: Array<{ id: string; charged: number; paid: number }> = [
    { id: 'arnold', charged: 35_000, paid: 0 },
    { id: 'keren', charged: 75_000, paid: 15_000 },
    { id: 'joan', charged: 15_000, paid: 15_000 },
    { id: 'sam', charged: 30_000, paid: 10_000 },
    { id: 'ben', charged: 25_000, paid: 10_000 },
    { id: 'esther', charged: 30_000, paid: 10_000 },
    { id: 'catherine', charged: 32_500, paid: 15_000 },
    { id: 'christine', charged: 15_000, paid: 15_000 },
    { id: 'enid', charged: 40_000, paid: 10_000 },
    { id: 'eric', charged: 0, paid: 0 },
  ];
  for (const lf of lateFees) {
    if (lf.charged > 0) {
      push({ membershipId: lf.id, type: 'late_fee_charged', amount: lf.charged, effectiveMonth: 6, sourceType: 'import', sourceId: null, reversesEntryId: null });
    }
    if (lf.paid > 0) {
      push({ membershipId: lf.id, type: 'late_fee_paid', amount: lf.paid, effectiveMonth: 6, sourceType: 'import', sourceId: null, reversesEntryId: null });
    }
  }

  // Loans: import recorded schedules (Ben uses recorded 40,000 interest per PRD migration rule)
  for (const spec of LOANS_2026) {
    push({
      membershipId: spec.loan.membershipId,
      type: 'loan_disbursed',
      amount: spec.loan.principal,
      effectiveMonth: spec.loan.disbursedMonth,
      sourceType: 'loan',
      sourceId: spec.loan.id,
      reversesEntryId: null,
    });

    if (spec.isKnownException) {
      push({
        membershipId: spec.loan.membershipId,
        type: 'loan_interest_charged',
        amount: 20_000,
        effectiveMonth: 8,
        sourceType: 'loan',
        sourceId: spec.loan.id,
        reversesEntryId: null,
      });
      push({
        membershipId: spec.loan.membershipId,
        type: 'loan_interest_charged',
        amount: 20_000,
        effectiveMonth: 9,
        sourceType: 'loan',
        sourceId: spec.loan.id,
        reversesEntryId: null,
      });
      push({
        membershipId: spec.loan.membershipId,
        type: 'loan_repayment_interest',
        amount: 40_000,
        effectiveMonth: 10,
        sourceType: 'loan',
        sourceId: spec.loan.id,
        reversesEntryId: null,
      });
      push({
        membershipId: spec.loan.membershipId,
        type: 'loan_repayment_principal',
        amount: 1_000_000,
        effectiveMonth: 10,
        sourceType: 'loan',
        sourceId: spec.loan.id,
        reversesEntryId: null,
      });
    } else {
      const schedule = computeLoanSchedule(spec.loan, spec.repayments, SETTINGS_2026, 11);
      for (const row of schedule.months) {
        if (row.interestCharged > 0) {
          push({
            membershipId: spec.loan.membershipId,
            type: 'loan_interest_charged',
            amount: row.interestCharged,
            effectiveMonth: row.month,
            sourceType: 'loan',
            sourceId: spec.loan.id,
            reversesEntryId: null,
          });
        }
        if (row.interestPaid > 0) {
          push({
            membershipId: spec.loan.membershipId,
            type: 'loan_repayment_interest',
            amount: row.interestPaid,
            effectiveMonth: row.month,
            sourceType: 'loan',
            sourceId: spec.loan.id,
            reversesEntryId: null,
          });
        }
        if (row.principalPaid > 0) {
          push({
            membershipId: spec.loan.membershipId,
            type: 'loan_repayment_principal',
            amount: row.principalPaid,
            effectiveMonth: row.month,
            sourceType: 'loan',
            sourceId: spec.loan.id,
            reversesEntryId: null,
          });
        }
      }
    }
  }

  // Unit trust interest: 197,400
  push({
    membershipId: null,
    type: 'unit_trust_interest',
    amount: 197_400,
    effectiveMonth: 12,
    sourceType: 'unit_trust',
    sourceId: 'ut-2026',
    reversesEntryId: null,
  });

  // Group expenses: 6 withdrawal fees of 2,185 + 10,000 transport = 23,110 -> Net Pool B = 174,290
  for (let i = 1; i <= 6; i++) {
    push({
      membershipId: null,
      type: 'group_expense',
      amount: 2_185,
      effectiveMonth: i * 2,
      sourceType: 'expense',
      sourceId: `exp-wf-${i}`,
      reversesEntryId: null,
    });
  }
  push({
    membershipId: null,
    type: 'group_expense',
    amount: 10_000,
    effectiveMonth: 12,
    sourceType: 'expense',
    sourceId: 'exp-transport',
    reversesEntryId: null,
  });

  return entries;
}

describe('2026 Golden Test — Year-End Payout Summary', () => {
  const entries = build2026Ledger();
  const summary = computeGroupSummary(MEMBERS_2026, entries, SETTINGS_2026);

  it('reproduces 2026 group pool totals, share-months, and exact payout sum to the shilling', () => {
    expect(summary.totalSavings).toBe(15_550_000);
    expect(summary.totalSavingsJanNov).toBe(15_250_000);
    expect(summary.totalSavingsDecember).toBe(300_000);
    expect(summary.totalLoanInterestCharged).toBe(1_233_200);
    expect(summary.totalLateFeesCharged).toBe(297_500);
    expect(summary.totalLateFeesOwed).toBe(197_500);
    expect(summary.totalLoanOwed).toBe(5_950_600);
    expect(summary.poolA).toBe(1_530_700);
    expect(summary.totalUnitTrustInterest).toBe(197_400);
    expect(summary.totalGroupExpenses).toBe(23_110);
    expect(summary.poolB).toBe(174_290);
    expect(summary.totalShareMonths).toBe(152.5);
    expect(summary.totalPoolAShareRoundedSum).toBe(1_530_700);
    // PRD explicitly notes Pool B rounded whole-shilling column sums to 174,291
    expect(summary.totalPoolBShareRoundedSum).toBe(174_291);
    expect(summary.totalPayoutExact).toBe(11_106_890);
  });

  it('reproduces Arnold worked example to the exact shilling', () => {
    const arnold = summary.members.find((m) => m.membershipId === 'arnold')!;
    expect(arnold.savingsTotal).toBe(1_100_000);
    expect(arnold.principalOwed).toBe(915_000);
    expect(arnold.interestOwed).toBe(0);
    expect(arnold.feesOwed).toBe(35_000);
    expect(arnold.shareMonths).toBe(11);
    expect(arnold.poolAShareRounded).toBe(110_411);
    expect(arnold.poolBShareRounded).toBe(12_572);
    expect(arnold.payoutExactWhole).toBe(272_983);
    expect(arnold.payoutRounded).toBe(273_000);
  });

  it('reproduces every single member row from the 2026 Summary sheet', () => {
    const expectedRows = [
      { id: 'arnold', savings: 1_100_000, loanOwed: 915_000, feesOwed: 35_000, sm: 11, poolA: 110_411, poolB: 12_572, formulaRounded: 273_000 },
      // Keren exact payout is 2,488,948.66; mathematically nearest 100 is 2,488,900 (workbook H4 had hand-typed 2,489,000)
      { id: 'keren', savings: 3_300_000, loanOwed: 1_120_000, feesOwed: 60_000, sm: 33, poolA: 331_233, poolB: 37_715, formulaRounded: 2_488_900 },
      { id: 'joan', savings: 1_200_000, loanOwed: 1_000_000, feesOwed: 0, sm: 11, poolA: 110_411, poolB: 12_572, formulaRounded: 323_000 },
      { id: 'sam', savings: 1_000_000, loanOwed: 0, feesOwed: 20_000, sm: 10, poolA: 100_374, poolB: 11_429, formulaRounded: 1_091_800 },
      { id: 'ben', savings: 1_000_000, loanOwed: 0, feesOwed: 15_000, sm: 10, poolA: 100_374, poolB: 11_429, formulaRounded: 1_096_800 },
      { id: 'esther', savings: 1_100_000, loanOwed: 1_000_000, feesOwed: 20_000, sm: 11, poolA: 110_411, poolB: 12_572, formulaRounded: 203_000 },
      { id: 'catherine', savings: 2_950_000, loanOwed: 285_600, feesOwed: 17_500, sm: 29.5, poolA: 296_103, poolB: 33_715, formulaRounded: 2_976_700 },
      { id: 'christine', savings: 1_100_000, loanOwed: 140_000, feesOwed: 0, sm: 11, poolA: 110_411, poolB: 12_572, formulaRounded: 1_083_000 },
      { id: 'enid', savings: 2_400_000, loanOwed: 1_080_000, feesOwed: 30_000, sm: 22, poolA: 220_822, poolB: 25_143, formulaRounded: 1_536_000 },
      { id: 'eric', savings: 400_000, loanOwed: 410_000, feesOwed: 0, sm: 4, poolA: 40_150, poolB: 4_572, formulaRounded: 34_700 },
    ];

    for (const exp of expectedRows) {
      const actual = summary.members.find((m) => m.membershipId === exp.id)!;
      expect(actual.savingsTotal, `${exp.id} savings`).toBe(exp.savings);
      expect(actual.loanTotalOwed, `${exp.id} loanOwed`).toBe(exp.loanOwed);
      expect(actual.feesOwed, `${exp.id} feesOwed`).toBe(exp.feesOwed);
      expect(actual.shareMonths, `${exp.id} shareMonths`).toBe(exp.sm);
      expect(actual.poolAShareRounded, `${exp.id} poolA`).toBe(exp.poolA);
      expect(actual.poolBShareRounded, `${exp.id} poolB`).toBe(exp.poolB);
      expect(actual.payoutRounded, `${exp.id} payoutRounded`).toBe(exp.formulaRounded);
    }

    // Verify cash balance equals total exact payout (no cash lost in the group!)
    const cash = computeCashCheck(entries, 11_106_890);
    expect(cash.expectedBalance).toBe(11_106_890);
    expect(cash.difference).toBe(0);
  });
});

describe('2026 Golden Test — Loan Interest Engine (8 of 9 exact + Ben documented exception)', () => {
  it('matches all 8 standard 2026 loans to the shilling and detects Ben 20,000 exception', () => {
    for (const spec of LOANS_2026) {
      const schedule = computeLoanSchedule(spec.loan, spec.repayments, SETTINGS_2026, 11);
      if (spec.isKnownException) {
        expect(schedule.totalInterestCharged).toBe(60_000);
        expect(schedule.totalInterestCharged - spec.recordedInterest).toBe(20_000);
        expect(schedule.totalOwed).toBe(0);
      } else {
        expect(schedule.totalInterestCharged, `${spec.loan.id} interest`).toBe(spec.recordedInterest);
        expect(schedule.totalOwed, `${spec.loan.id} owed`).toBe(spec.expectedOwed);
      }
    }
  });
});
