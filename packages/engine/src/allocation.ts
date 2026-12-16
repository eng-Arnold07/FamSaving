import { computeLateFee } from './calculation.js';
import { formatUgxNumber, getMonthDeadlineDate, isPaymentLate } from './format.js';
import { assertWholeUgx } from './rational.js';
import type {
  AllocationLine,
  AllocationSuggestion,
  AllocationSuggestionInput,
  AllocationValidationResult,
} from './types.js';

/**
 * Smart background allocation builder per UX §2:
 * - Picks oldest unpaid saving month.
 * - Prefills monthly commitment + late fee if paidOnDate is after that month's deadline.
 * - When a custom amount is entered, fills unpaid months oldest first (up to commitment each),
 *   then late fees for those / pending months, then active loans.
 */
export function suggestDepositAllocation(input: AllocationSuggestionInput): AllocationSuggestion {
  const {
    membershipId,
    monthlyCommitment,
    savingsByMonth,
    unpaidFeesByMonth,
    activeLoans,
    paidOnDate,
    currentMonth,
    settings,
    totalAmountOverride,
  } = input;

  // Identify unpaid saving months from 1..savingMonths
  const unpaidMonths: Array<{ month: number; shortfall: number }> = [];
  for (let month = 1; month <= settings.savingMonths; month++) {
    const saved = savingsByMonth[month] ?? 0;
    const shortfall = Math.max(0, monthlyCommitment - saved);
    if (shortfall > 0) {
      unpaidMonths.push({ month, shortfall });
    }
  }

  // Case 1: Initial default suggestion (no override entered yet)
  if (totalAmountOverride === undefined || totalAmountOverride === null) {
    const firstUnpaid = unpaidMonths[0];
    if (firstUnpaid) {
      const late = isPaymentLate(
        paidOnDate,
        settings.year,
        firstUnpaid.month,
        settings.deadlineDay,
      );
      const lateFee = late ? computeLateFee(firstUnpaid.shortfall, settings) : 0;
      const lines: AllocationLine[] = [
        {
          beneficiaryMembershipId: membershipId,
          type: 'saving',
          amount: firstUnpaid.shortfall,
          forMonth: firstUnpaid.month,
          loanId: null,
          note: null,
        },
      ];
      if (lateFee > 0) {
        lines.push({
          beneficiaryMembershipId: membershipId,
          type: 'late_fee',
          amount: lateFee,
          forMonth: firstUnpaid.month,
          loanId: null,
          note: null,
        });
      }
      return {
        suggestedTotal: firstUnpaid.shortfall + lateFee,
        lines,
        primarySavingMonth: firstUnpaid.month,
        includesLateFee: lateFee > 0,
        lateDeadlineDate: late
          ? getMonthDeadlineDate(settings.year, firstUnpaid.month, settings.deadlineDay)
          : null,
      };
    }

    // All Jan-Nov saving months complete: check unpaid late fees, then active loan, else December saving
    const pendingFeeMonths = Object.entries(unpaidFeesByMonth)
      .map(([m, amt]) => ({ month: Number(m), amount: amt }))
      .filter((x) => x.amount > 0)
      .sort((a, b) => a.month - b.month);

    if (pendingFeeMonths.length > 0) {
      const fee = pendingFeeMonths[0];
      return {
        suggestedTotal: fee.amount,
        lines: [
          {
            beneficiaryMembershipId: membershipId,
            type: 'late_fee',
            amount: fee.amount,
            forMonth: fee.month,
            loanId: null,
            note: null,
          },
        ],
        primarySavingMonth: null,
        includesLateFee: true,
        lateDeadlineDate: null,
      };
    }

    const firstActiveLoan = activeLoans.find((l) => l.totalOwed > 0);
    if (firstActiveLoan) {
      const defaultRepay = Math.min(monthlyCommitment, firstActiveLoan.totalOwed);
      return {
        suggestedTotal: defaultRepay,
        lines: [
          {
            beneficiaryMembershipId: membershipId,
            type: 'loan_repayment',
            amount: defaultRepay,
            forMonth: currentMonth,
            loanId: firstActiveLoan.loanId,
            note: null,
          },
        ],
        primarySavingMonth: null,
        includesLateFee: false,
        lateDeadlineDate: null,
      };
    }

    return {
      suggestedTotal: monthlyCommitment,
      lines: [
        {
          beneficiaryMembershipId: membershipId,
          type: 'saving',
          amount: monthlyCommitment,
          forMonth: 12,
          loanId: null,
          note: null,
        },
      ],
      primarySavingMonth: 12,
      includesLateFee: false,
      lateDeadlineDate: null,
    };
  }

  // Case 2: Explicit amount entered — allocate automatically
  assertWholeUgx(totalAmountOverride, 'totalAmountOverride');
  if (totalAmountOverride <= 0) {
    return {
      suggestedTotal: 0,
      lines: [],
      primarySavingMonth: unpaidMonths[0]?.month ?? null,
      includesLateFee: false,
      lateDeadlineDate: null,
    };
  }

  let remaining = totalAmountOverride;
  const lines: AllocationLine[] = [];
  let primarySavingMonth: number | null = null;
  let includesLateFee = false;
  let lateDeadlineDate: string | null = null;

  // Step A: Fill unpaid months that are due (<= currentMonth) oldest first, pairing immediate late fees when paid late
  const dueUnpaidMonths = unpaidMonths.filter((m) => m.month <= currentMonth);
  const futureUnpaidMonths = unpaidMonths.filter((m) => m.month > currentMonth);

  for (const item of dueUnpaidMonths) {
    if (remaining <= 0) break;
    const late = isPaymentLate(paidOnDate, settings.year, item.month, settings.deadlineDay);
    const savingPortion = Math.min(remaining, item.shortfall);
    lines.push({
      beneficiaryMembershipId: membershipId,
      type: 'saving',
      amount: savingPortion,
      forMonth: item.month,
      loanId: null,
      note: null,
    });
    if (primarySavingMonth === null) {
      primarySavingMonth = item.month;
    }
    remaining -= savingPortion;

    if (late && remaining > 0) {
      const feeDue = computeLateFee(savingPortion, settings);
      const feePortion = Math.min(remaining, feeDue);
      if (feePortion > 0) {
        lines.push({
          beneficiaryMembershipId: membershipId,
          type: 'late_fee',
          amount: feePortion,
          forMonth: item.month,
          loanId: null,
          note: null,
        });
        includesLateFee = true;
        lateDeadlineDate =
          lateDeadlineDate ?? getMonthDeadlineDate(settings.year, item.month, settings.deadlineDay);
        remaining -= feePortion;
      }
    }
  }

  // Step B: Existing unpaid late fees from prior months
  const existingFeeEntries = Object.entries(unpaidFeesByMonth)
    .map(([m, amt]) => ({ month: Number(m), amount: amt }))
    .filter((x) => x.amount > 0)
    .sort((a, b) => a.month - b.month);

  for (const fee of existingFeeEntries) {
    if (remaining <= 0) break;
    const feePortion = Math.min(remaining, fee.amount);
    lines.push({
      beneficiaryMembershipId: membershipId,
      type: 'late_fee',
      amount: feePortion,
      forMonth: fee.month,
      loanId: null,
      note: null,
    });
    includesLateFee = true;
    remaining -= feePortion;
  }

  // Step C: Future unpaid saving months (prepayment) if user has no active loan OR after due months
  for (const item of futureUnpaidMonths) {
    if (remaining <= 0) break;
    // If there's an active loan and the user already covered due months, direct remainder to active loan first
    const hasActiveLoan = activeLoans.some((l) => l.totalOwed > 0);
    if (hasActiveLoan) {
      break;
    }
    const savingPortion = Math.min(remaining, item.shortfall);
    lines.push({
      beneficiaryMembershipId: membershipId,
      type: 'saving',
      amount: savingPortion,
      forMonth: item.month,
      loanId: null,
      note: null,
    });
    if (primarySavingMonth === null) {
      primarySavingMonth = item.month;
    }
    remaining -= savingPortion;
  }

  // Step D: Active loans
  for (const loan of activeLoans) {
    if (remaining <= 0) break;
    if (loan.totalOwed <= 0) continue;
    const repayPortion = Math.min(remaining, loan.totalOwed);
    lines.push({
      beneficiaryMembershipId: membershipId,
      type: 'loan_repayment',
      amount: repayPortion,
      forMonth: currentMonth,
      loanId: loan.loanId,
      note: null,
    });
    remaining -= repayPortion;
  }

  // Step E: Any remaining excess rolls into future saving months (or December saving)
  for (const item of futureUnpaidMonths) {
    if (remaining <= 0) break;
    if (lines.some((l) => l.type === 'saving' && l.forMonth === item.month)) {
      continue;
    }
    const savingPortion = Math.min(remaining, item.shortfall);
    lines.push({
      beneficiaryMembershipId: membershipId,
      type: 'saving',
      amount: savingPortion,
      forMonth: item.month,
      loanId: null,
      note: null,
    });
    if (primarySavingMonth === null) {
      primarySavingMonth = item.month;
    }
    remaining -= savingPortion;
  }

  if (remaining > 0) {
    lines.push({
      beneficiaryMembershipId: membershipId,
      type: 'saving',
      amount: remaining,
      forMonth: 12,
      loanId: null,
      note: null,
    });
    if (primarySavingMonth === null) {
      primarySavingMonth = 12;
    }
  }

  return {
    suggestedTotal: totalAmountOverride,
    lines,
    primarySavingMonth,
    includesLateFee,
    lateDeadlineDate,
  };
}

export function validateAllocationLines(
  totalAmount: number,
  lines: AllocationLine[],
): AllocationValidationResult {
  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) {
    return {
      valid: false,
      sum: 0,
      error: 'Enter the amount on the receipt.',
    };
  }
  if (lines.length === 0) {
    return {
      valid: false,
      sum: 0,
      error: 'Add at least one line for where the money goes.',
    };
  }

  let sum = 0;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.amount) || line.amount <= 0) {
      return {
        valid: false,
        sum,
        error: 'Each line needs a whole UGX amount.',
      };
    }
    if (line.type === 'saving' && (!line.forMonth || line.forMonth < 1 || line.forMonth > 12)) {
      return {
        valid: false,
        sum,
        error: 'Pick a month for each saving line.',
      };
    }
    if (line.type === 'late_fee' && (!line.forMonth || line.forMonth < 1 || line.forMonth > 12)) {
      return {
        valid: false,
        sum,
        error: 'Pick a month for each late fee.',
      };
    }
    if (line.type === 'loan_repayment' && !line.loanId) {
      return {
        valid: false,
        sum,
        error: 'Pick which loan this repayment is for.',
      };
    }
    if (line.type === 'other' && (!line.note || line.note.trim().length === 0)) {
      return {
        valid: false,
        sum,
        error: 'Add a short note for the other line.',
      };
    }
    sum += line.amount;
  }

  if (sum !== totalAmount) {
    return {
      valid: false,
      sum,
      error: `The lines add to ${formatUgxNumber(sum)}. The receipt says ${formatUgxNumber(totalAmount)}.`,
    };
  }

  return { valid: true, sum, error: null };
}
