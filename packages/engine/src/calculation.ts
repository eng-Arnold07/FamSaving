import { computeMonthlyLoanInterest } from './loans.js';
import {
  ZERO_RATIONAL,
  addRational,
  assertWholeUgx,
  divRational,
  mulRational,
  rational,
  rationalToNumber,
  roundHalfUpToInt,
  roundToNearestUnit,
} from './rational.js';
import type {
  CashCheckResult,
  FiscalYearSettings,
  GroupYearSummary,
  LedgerEntry,
  LoanRecord,
  MemberRecord,
  MemberYearSummary,
} from './types.js';

export function computeLateFee(savingAmount: number, settings: FiscalYearSettings): number {
  assertWholeUgx(savingAmount, 'savingAmount');
  if (savingAmount <= 0) {
    return 0;
  }
  return roundHalfUpToInt(rational(savingAmount * settings.lateFeePerShare, settings.shareUnit));
}

interface MemberAccumulator {
  savingsByMonth: Record<number, number>;
  savingsJanNov: number;
  savingsDecember: number;
  principalDisbursed: number;
  principalRepaid: number;
  interestCharged: number;
  interestPaid: number;
  feesCharged: number;
  feesPaid: number;
  payoutSettled: number;
}

function emptyAccumulator(): MemberAccumulator {
  return {
    savingsByMonth: {},
    savingsJanNov: 0,
    savingsDecember: 0,
    principalDisbursed: 0,
    principalRepaid: 0,
    interestCharged: 0,
    interestPaid: 0,
    feesCharged: 0,
    feesPaid: 0,
    payoutSettled: 0,
  };
}

/**
 * Pure calculation engine deriving every member and group figure from immutable ledger entries.
 */
export function computeGroupSummary(
  members: MemberRecord[],
  ledgerEntries: LedgerEntry[],
  settings: FiscalYearSettings,
): GroupYearSummary {
  const accumulators = new Map<string, MemberAccumulator>();
  for (const m of members) {
    accumulators.set(m.membershipId, emptyAccumulator());
  }

  let totalUnitTrustInterest = 0;
  let totalGroupExpenses = 0;

  for (const entry of ledgerEntries) {
    assertWholeUgx(entry.amount, `ledgerEntry(${entry.id}).amount`);

    if (entry.type === 'unit_trust_interest') {
      totalUnitTrustInterest += entry.amount;
      continue;
    }
    if (entry.type === 'group_expense') {
      totalGroupExpenses += entry.amount;
      continue;
    }

    if (!entry.membershipId) {
      throw new Error(`Ledger entry ${entry.id} of type ${entry.type} requires membershipId`);
    }
    const acc = accumulators.get(entry.membershipId);
    if (!acc) {
      throw new Error(`Unknown membershipId ${entry.membershipId} on ledger entry ${entry.id}`);
    }

    switch (entry.type) {
      case 'saving': {
        acc.savingsByMonth[entry.effectiveMonth] =
          (acc.savingsByMonth[entry.effectiveMonth] ?? 0) + entry.amount;
        if (entry.effectiveMonth <= settings.savingMonths) {
          acc.savingsJanNov += entry.amount;
        } else {
          acc.savingsDecember += entry.amount;
        }
        break;
      }
      case 'late_fee_charged':
        acc.feesCharged += entry.amount;
        break;
      case 'late_fee_paid':
        acc.feesPaid += entry.amount;
        break;
      case 'loan_disbursed':
        acc.principalDisbursed += entry.amount;
        break;
      case 'loan_interest_charged':
        acc.interestCharged += entry.amount;
        break;
      case 'loan_repayment_interest':
        acc.interestPaid += entry.amount;
        break;
      case 'loan_repayment_principal':
        acc.principalRepaid += entry.amount;
        break;
      case 'payout':
        acc.payoutSettled += entry.amount;
        break;
    }
  }

  let totalSavingsJanNov = 0;
  let totalSavingsDecember = 0;
  let totalPrincipalDisbursed = 0;
  let totalPrincipalOwed = 0;
  let totalLoanInterestCharged = 0;
  let totalLoanInterestPaid = 0;
  let totalLoanInterestOwed = 0;
  let totalLateFeesCharged = 0;
  let totalLateFeesPaid = 0;
  let totalLateFeesOwed = 0;
  let totalPayoutSettled = 0;
  let totalShareMonthsRational = ZERO_RATIONAL;

  const preSummaries = members.map((member) => {
    const acc = accumulators.get(member.membershipId)!;
    const savingsTotal = acc.savingsJanNov + acc.savingsDecember;
    const shareMonthsRational = rational(acc.savingsJanNov, settings.shareUnit);
    const principalOwed = acc.principalDisbursed - acc.principalRepaid;
    const interestOwed = acc.interestCharged - acc.interestPaid;
    const feesOwed = acc.feesCharged - acc.feesPaid;

    totalSavingsJanNov += acc.savingsJanNov;
    totalSavingsDecember += acc.savingsDecember;
    totalPrincipalDisbursed += acc.principalDisbursed;
    totalPrincipalOwed += principalOwed;
    totalLoanInterestCharged += acc.interestCharged;
    totalLoanInterestPaid += acc.interestPaid;
    totalLoanInterestOwed += interestOwed;
    totalLateFeesCharged += acc.feesCharged;
    totalLateFeesPaid += acc.feesPaid;
    totalLateFeesOwed += feesOwed;
    totalPayoutSettled += acc.payoutSettled;
    totalShareMonthsRational = addRational(totalShareMonthsRational, shareMonthsRational);

    return {
      member,
      acc,
      savingsTotal,
      shareMonthsRational,
      principalOwed,
      interestOwed,
      feesOwed,
    };
  });

  const poolA = totalLoanInterestCharged + totalLateFeesCharged;
  const poolB = totalUnitTrustInterest - totalGroupExpenses;
  const poolARational = rational(poolA);
  const poolBRational = rational(poolB);

  let totalPoolAShareRoundedSum = 0;
  let totalPoolBShareRoundedSum = 0;
  let totalPayoutExactRational = ZERO_RATIONAL;
  let totalPayoutRounded = 0;

  const memberSummaries: MemberYearSummary[] = preSummaries.map((item) => {
    const hasShares = totalShareMonthsRational.num > 0n && item.shareMonthsRational.num > 0n;
    const shareFraction = hasShares
      ? divRational(item.shareMonthsRational, totalShareMonthsRational)
      : ZERO_RATIONAL;

    const poolAShareExact = hasShares ? mulRational(shareFraction, poolARational) : ZERO_RATIONAL;
    const poolBShareExact = hasShares ? mulRational(shareFraction, poolBRational) : ZERO_RATIONAL;
    const poolAShareRounded = roundHalfUpToInt(poolAShareExact);
    const poolBShareRounded = roundHalfUpToInt(poolBShareExact);

    const netBase = item.savingsTotal - item.principalOwed - item.interestOwed - item.feesOwed;
    const payoutExactRational = addRational(
      rational(netBase),
      addRational(poolAShareExact, poolBShareExact),
    );
    const payoutExactWhole = roundHalfUpToInt(payoutExactRational);
    const payoutRounded = roundToNearestUnit(payoutExactRational, settings.roundingUnit);

    totalPoolAShareRoundedSum += poolAShareRounded;
    totalPoolBShareRoundedSum += poolBShareRounded;
    totalPayoutExactRational = addRational(totalPayoutExactRational, payoutExactRational);
    totalPayoutRounded += payoutRounded;

    return {
      membershipId: item.member.membershipId,
      name: item.member.name,
      monthlyCommitment: item.member.monthlyCommitment,
      status: item.member.status,
      savingsByMonth: item.acc.savingsByMonth,
      savingsJanNov: item.acc.savingsJanNov,
      savingsDecember: item.acc.savingsDecember,
      savingsTotal: item.savingsTotal,
      shareMonthsRational: item.shareMonthsRational,
      shareMonths: rationalToNumber(item.shareMonthsRational),
      poolSharePct: rationalToNumber(shareFraction) * 100,
      principalOwed: item.principalOwed,
      interestCharged: item.acc.interestCharged,
      interestPaid: item.acc.interestPaid,
      interestOwed: item.interestOwed,
      loanTotalOwed: item.principalOwed + item.interestOwed,
      feesCharged: item.acc.feesCharged,
      feesPaid: item.acc.feesPaid,
      feesOwed: item.feesOwed,
      poolAShareExact,
      poolBShareExact,
      poolAShareRounded,
      poolBShareRounded,
      payoutExactRational,
      payoutExactWhole,
      payoutRounded,
      payoutSettled: item.acc.payoutSettled,
    };
  });

  const totalPayoutExact = roundHalfUpToInt(totalPayoutExactRational);

  return {
    year: settings.year,
    members: memberSummaries,
    totalSavings: totalSavingsJanNov + totalSavingsDecember,
    totalSavingsJanNov,
    totalSavingsDecember,
    totalPrincipalDisbursed,
    totalPrincipalOwed,
    totalLoanInterestCharged,
    totalLoanInterestPaid,
    totalLoanInterestOwed,
    totalLoanOwed: totalPrincipalOwed + totalLoanInterestOwed,
    totalLateFeesCharged,
    totalLateFeesPaid,
    totalLateFeesOwed,
    totalUnitTrustInterest,
    totalGroupExpenses,
    poolA,
    poolB,
    totalShareMonthsRational,
    totalShareMonths: rationalToNumber(totalShareMonthsRational),
    totalPoolAShareRoundedSum,
    totalPoolBShareRoundedSum,
    totalPayoutExact,
    totalPayoutRounded,
    roundingDifference: totalPayoutRounded - totalPayoutExact,
    totalPayoutSettled,
  };
}

/**
 * Simulates projected year-end figures per PRD assumptions:
 * (a) & (b) Every active member pays their commitment on time every remaining saving month (currentMonth..savingMonths).
 * (c) Active loans receive no further repayments, so monthly interest continues accruing through savingMonths.
 * (d) Unit trust income continues at its average monthly rate so far.
 */
export function computeProjectedYearEnd(
  members: MemberRecord[],
  ledgerEntries: LedgerEntry[],
  loans: LoanRecord[],
  settings: FiscalYearSettings,
  currentMonth: number,
): GroupYearSummary {
  if (!Number.isInteger(currentMonth) || currentMonth < 1 || currentMonth > 12) {
    throw new Error('currentMonth must be between 1 and 12');
  }

  const simulatedEntries: LedgerEntry[] = [...ledgerEntries];
  let simSeq = 1;

  // Compute current verified savings per member per month
  const savingsPerMemberMonth = new Map<string, number>();
  const principalByLoan = new Map<string, number>();
  const postedInterestLoanMonths = new Set<string>();
  let totalUnitTrustSoFar = 0;

  for (const entry of ledgerEntries) {
    if (entry.type === 'saving' && entry.membershipId) {
      const key = `${entry.membershipId}:${entry.effectiveMonth}`;
      savingsPerMemberMonth.set(key, (savingsPerMemberMonth.get(key) ?? 0) + entry.amount);
    } else if (entry.type === 'loan_disbursed' && entry.sourceId) {
      principalByLoan.set(entry.sourceId, (principalByLoan.get(entry.sourceId) ?? 0) + entry.amount);
    } else if (entry.type === 'loan_repayment_principal' && entry.sourceId) {
      principalByLoan.set(entry.sourceId, (principalByLoan.get(entry.sourceId) ?? 0) - entry.amount);
    } else if (entry.type === 'loan_interest_charged' && entry.sourceId) {
      postedInterestLoanMonths.add(`${entry.sourceId}:${entry.effectiveMonth}`);
    } else if (entry.type === 'unit_trust_interest') {
      totalUnitTrustSoFar += entry.amount;
    }
  }

  // (a) & (b) Remaining savings for active members from currentMonth to savingMonths
  for (const member of members) {
    if (member.status !== 'active') {
      continue;
    }
    const startMonth = Math.max(currentMonth, member.joinedMonth);
    for (let month = startMonth; month <= settings.savingMonths; month++) {
      const key = `${member.membershipId}:${month}`;
      const alreadySaved = savingsPerMemberMonth.get(key) ?? 0;
      const remaining = member.monthlyCommitment - alreadySaved;
      if (remaining > 0) {
        simulatedEntries.push({
          id: `sim-saving-${simSeq++}`,
          membershipId: member.membershipId,
          type: 'saving',
          amount: remaining,
          effectiveMonth: month,
          sourceType: 'projection',
          sourceId: null,
          reversesEntryId: null,
        });
      }
    }
  }

  // (c) Remaining loan interest (cautious view: no further repayments)
  for (const loan of loans) {
    if (loan.status !== 'active') {
      continue;
    }
    const outstandingPrincipal = principalByLoan.get(loan.id) ?? loan.principal;
    if (outstandingPrincipal <= 0) {
      continue;
    }
    const startMonth = Math.max(loan.disbursedMonth, currentMonth);
    for (let month = startMonth; month <= settings.savingMonths; month++) {
      const interestKey = `${loan.id}:${month}`;
      if (postedInterestLoanMonths.has(interestKey)) {
        continue;
      }
      const monthlyInterest = computeMonthlyLoanInterest(
        outstandingPrincipal,
        settings.loanRateMonthlyBps,
      );
      simulatedEntries.push({
        id: `sim-loan-int-${simSeq++}`,
        membershipId: loan.membershipId,
        type: 'loan_interest_charged',
        amount: monthlyInterest,
        effectiveMonth: month,
        sourceType: 'projection',
        sourceId: loan.id,
        reversesEntryId: null,
      });
    }
  }

  // (d) Project unit trust interest at average monthly rate so far for remaining months of the year
  const remainingMonths = Math.max(0, 12 - currentMonth);
  if (totalUnitTrustSoFar > 0 && remainingMonths > 0) {
    const projectedAdditionalUt = roundHalfUpToInt(
      rational(totalUnitTrustSoFar * remainingMonths, currentMonth),
    );
    simulatedEntries.push({
      id: `sim-ut-${simSeq++}`,
      membershipId: null,
      type: 'unit_trust_interest',
      amount: projectedAdditionalUt,
      effectiveMonth: 12,
      sourceType: 'projection',
      sourceId: null,
      reversesEntryId: null,
    });
  }

  return computeGroupSummary(members, simulatedEntries, settings);
}

/**
 * Computes expected unit trust cash balance vs latest statement balance.
 */
export function computeCashCheck(
  ledgerEntries: LedgerEntry[],
  statementBalance: number | null,
): CashCheckResult {
  if (statementBalance !== null) {
    assertWholeUgx(statementBalance, 'statementBalance');
  }

  let verifiedDepositsIn = 0;
  let unitTrustInterestIn = 0;
  let loansDisbursedOut = 0;
  let groupExpensesOut = 0;
  let payoutsOut = 0;

  for (const entry of ledgerEntries) {
    assertWholeUgx(entry.amount, `ledgerEntry(${entry.id}).amount`);
    switch (entry.type) {
      case 'saving':
      case 'late_fee_paid':
      case 'loan_repayment_interest':
      case 'loan_repayment_principal':
        verifiedDepositsIn += entry.amount;
        break;
      case 'unit_trust_interest':
        unitTrustInterestIn += entry.amount;
        break;
      case 'loan_disbursed':
        loansDisbursedOut += entry.amount;
        break;
      case 'group_expense':
        groupExpensesOut += entry.amount;
        break;
      case 'payout':
        payoutsOut += entry.amount;
        break;
      case 'late_fee_charged':
      case 'loan_interest_charged':
        // Non-cash accrual charges do not change cash balance until collected
        break;
    }
  }

  const expectedBalance =
    verifiedDepositsIn + unitTrustInterestIn - loansDisbursedOut - groupExpensesOut - payoutsOut;

  return {
    verifiedDepositsIn,
    unitTrustInterestIn,
    loansDisbursedOut,
    groupExpensesOut,
    payoutsOut,
    expectedBalance,
    statementBalance,
    difference: statementBalance !== null ? statementBalance - expectedBalance : null,
  };
}
