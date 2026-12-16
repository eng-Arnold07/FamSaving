'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AllocationSuggestion, FiscalYearSettings, LoanScheduleResult } from '@famsaving/engine';
import type { AuthSession } from './auth';

export interface DashboardData {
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
  };
  todayIso: string;
  currentMonth: number;
  statusLine: { tone: 'ok' | 'late' | 'due'; text: string };
  commitmentLocked: boolean;
  closedToday: {
    savingsTotal: number;
    savingsByMonth: Record<number, number>;
    principalOwed: number;
    interestOwed: number;
    loanTotalOwed: number;
    feesOwed: number;
    totalOwed: number;
    shareMonths: number;
    poolSharePct: number;
    poolAShare: number;
    poolBShare: number;
    totalProfitsShare: number;
    payoutExact: number;
    payoutRounded: number;
    payoutSettled: number;
  } | null;
  projected: {
    savingsTotal: number;
    principalOwed: number;
    interestOwed: number;
    loanTotalOwed: number;
    feesOwed: number;
    totalOwed: number;
    shareMonths: number;
    poolSharePct: number;
    poolAShare: number;
    poolBShare: number;
    totalProfitsShare: number;
    payoutExact: number;
    payoutRounded: number;
  } | null;
  receiptBySavingMonth: Record<number, { depositId: string; receiptUrl: string; status: string }>;
  pendingSavingMonths: number[];
  lateFees: Array<{ month: number; charged: number; paid: number; pending: number; status: string }>;
  unpaidFeesByMonth: Record<number, number>;
  loans: Array<{
    id: string;
    principal: number;
    disbursedOn: string;
    disbursedMonth: number;
    status: 'active' | 'repaid';
    approvedByName: string | null;
    disbursementReceiptUrl: string | null;
    schedule: LoanScheduleResult;
  }>;
  loanRequests: Array<{
    id: string;
    amount: number;
    status: string;
    declineReason: string | null;
    createdAt: string;
  }>;
  borrowing: {
    maxLimit: number;
    principalOwed: number;
    availableLimit: number;
    remainingExpectedSavings: number;
  };
  deposits: Array<{
    id: string;
    submittedBy: string;
    submittedByName: string;
    totalAmount: number;
    paidOn: string;
    receiptUrl: string;
    receiptPath: string;
    status: 'pending' | 'verified' | 'rejected' | 'withdrawn';
    rejectReason: string | null;
    createdAt: string;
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
  rejectedDeposits: DashboardData['deposits'];
  suggestedDeposit: AllocationSuggestion | null;
  memberPicker: Array<{ membershipId: string; profileId: string; fullName: string }>;
  groupTotals: {
    totalSavings: number;
    totalShares: number;
    poolTotal: number;
    activeMemberCount: number;
  };
  notifications: Array<{
    id: string;
    kind: string;
    title: string;
    body: string;
    readAt: string | null;
    createdAt: string;
  }>;
  auditLog: Array<{ id: string; action: string; entity: string; at: string }>;
}

const YEAR_STORAGE_KEY = 'famsaving_selected_year';

export function getStoredYear(): number | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(YEAR_STORAGE_KEY);
  const num = raw ? Number(raw) : NaN;
  return Number.isInteger(num) ? num : null;
}

export function setStoredYear(year: number | null): void {
  if (typeof window === 'undefined') return;
  if (year === null) window.localStorage.removeItem(YEAR_STORAGE_KEY);
  else window.localStorage.setItem(YEAR_STORAGE_KEY, String(year));
}

export function useDashboard(explicitYear?: number | null) {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const yearToUse = explicitYear ?? getStoredYear();
    const qs = yearToUse ? `?year=${yearToUse}` : '';
    try {
      const res = await fetch(`/api/dashboard${qs}`, { cache: 'no-store' });
      if (res.status === 401) {
        router.replace('/login');
        return;
      }
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? 'Could not load your account.');
        return;
      }
      const json = (await res.json()) as DashboardData;
      setData(json);
      setError(null);
    } catch {
      setError('You appear to be offline.');
    } finally {
      setLoading(false);
    }
  }, [explicitYear, router]);

  useEffect(() => {
    load();
    const onSynced = () => load();
    window.addEventListener('famsaving:synced', onSynced);
    return () => window.removeEventListener('famsaving:synced', onSynced);
  }, [load]);

  return { data, loading, error, reload: load };
}
