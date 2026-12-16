'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CashCheckResult, FiscalYearSettings, LoanScheduleResult } from '@famsaving/engine';
import type { AuthSession } from './auth';
import { getStoredYear } from './use-dashboard';

export interface TreasurerOverviewData {
  session: AuthSession;
  fiscalYear: {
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
  };
  todayIso: string;
  currentMonth: number;
  members: Array<{
    membershipId: string;
    profileId: string;
    name: string;
    phone: string;
    role: 'member' | 'treasurer';
    status: 'pending' | 'active' | 'left';
    promotionProposedBy: string | null;
    monthlyCommitment: number;
    savingsTotal: number;
    principalOwed: number;
    interestOwed: number;
    loanTotalOwed: number;
    feesOwed: number;
    shareMonths: number;
    poolAShare: number;
    poolBShare: number;
    payoutClosedToday: number;
    payoutExactToday: number;
    payoutProjected: number;
    missedMonths: number;
    loanExceedsRemainingSavings: boolean;
    remainingExpectedSavings: number;
    settledAmount: number;
    settledAt: string | null;
  }>;
  totals: {
    totalSavings: number;
    totalPrincipalDisbursed: number;
    totalLoanOwed: number;
    totalLoanInterestCharged: number;
    totalLoanInterestPaid: number;
    totalLateFeesCharged: number;
    totalLateFeesPaid: number;
    totalLateFeesOwed: number;
    totalUnitTrustInterest: number;
    totalGroupExpenses: number;
    poolA: number;
    poolB: number;
    totalShareMonths: number;
    totalPayoutExactToday: number;
    totalPayoutRoundedToday: number;
    roundingDifferenceToday: number;
    totalPayoutProjected: number;
  };
  cashCheck: CashCheckResult & { latestStatementDate: string | null };
  attention: Array<{ kind: string; title: string; detail: string; href: string }>;
  verificationQueue: Array<{
    id: string;
    submittedBy: string;
    submittedByName: string;
    totalAmount: number;
    paidOn: string;
    receiptUrl: string;
    createdAt: string;
    flags: string[];
    canVerify: boolean;
    lines: Array<{
      id: string;
      beneficiaryMembershipId: string;
      beneficiaryName: string;
      type: 'saving' | 'late_fee' | 'loan_repayment' | 'other';
      amount: number;
      forMonth: number | null;
      loanId: string | null;
      note: string | null;
    }>;
  }>;
  loanRequests: Array<{
    id: string;
    membershipId: string;
    memberName: string;
    amount: number;
    status: string;
    declineReason: string | null;
    decidedByName: string | null;
    createdAt: string;
    canDecide: boolean;
    borrowing: {
      maxLimit: number;
      principalOwed: number;
      availableLimit: number;
      remainingExpectedSavings: number;
    };
    savingsToDate: number;
    currentLoanOwed: number;
    exceedsRemainingSavings: boolean;
  }>;
  loans: Array<{
    id: string;
    membershipId: string;
    memberName: string;
    principal: number;
    disbursedOn: string;
    status: 'active' | 'repaid';
    approvedByName: string | null;
    disbursementReceiptUrl: string | null;
    schedule: LoanScheduleResult;
  }>;
  unitTrustStatements: Array<{
    id: string;
    periodEnd: string;
    interestAmount: number;
    closingBalance: number | null;
    statementUrl: string | null;
  }>;
  expenses: Array<{
    id: string;
    spentOn: string;
    category: 'withdraw_fee' | 'transport' | 'other';
    amount: number;
    note: string | null;
    receiptUrl: string | null;
  }>;
}

export function useTreasurerOverview() {
  const router = useRouter();
  const [data, setData] = useState<TreasurerOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const year = getStoredYear();
    const qs = year ? `?year=${year}` : '';
    try {
      const res = await fetch(`/api/treasurer/overview${qs}`, { cache: 'no-store' });
      if (res.status === 401) {
        router.replace('/login');
        return;
      }
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) {
        setError('Could not load group overview.');
        return;
      }
      setData((await res.json()) as TreasurerOverviewData);
      setError(null);
    } catch {
      setError('Could not reach FamSaving.');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  return { data, loading, error, reload: load };
}
