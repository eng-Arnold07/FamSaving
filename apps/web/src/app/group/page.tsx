'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronRight,
  Download,
  FileSpreadsheet,
} from 'lucide-react';
import { formatShortDate, formatUgx, formatUgxNumber } from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { GroupSubNav } from '@/components/GroupSubNav';
import { ListSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useToast } from '@/components/Toast';
import { useTreasurerOverview } from '@/lib/use-treasurer';

type SortField =
  | 'name'
  | 'monthlyCommitment'
  | 'savingsTotal'
  | 'loanTotalOwed'
  | 'feesOwed'
  | 'shareMonths'
  | 'payoutProjected'
  | 'payoutClosedToday';

export default function GroupOverviewPage() {
  const { data, loading, reload } = useTreasurerOverview();
  const { showToast } = useToast();

  const [sortBy, setSortBy] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [balanceSheetOpen, setBalanceSheetOpen] = useState(false);
  const [statementBalInput, setStatementBalInput] = useState('');
  const [statementDate, setStatementDate] = useState('');
  const [savingBal, setSavingBal] = useState(false);

  const sortedMembers = useMemo(() => {
    if (!data) return [];
    const copy = [...data.members];
    copy.sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (typeof av === 'string' && typeof bv === 'string') {
        return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      return sortDir === 'asc' ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });
    return copy;
  }, [data, sortBy, sortDir]);

  const toggleSort = (field: SortField) => {
    if (sortBy === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  const handleSaveStatementBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = statementBalInput.replace(/\D/g, '');
    if (!digits) return;
    setSavingBal(true);
    try {
      const res = await fetch('/api/treasurer/unit-trust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interestAmount: 0,
          closingBalance: Number(digits),
          periodEnd: statementDate || data?.todayIso,
        }),
      });
      if (res.ok) {
        setBalanceSheetOpen(false);
        setStatementBalInput('');
        showToast({ message: 'Statement balance updated.' });
        await reload();
      }
    } finally {
      setSavingBal(false);
    }
  };

  if (loading || !data) {
    return (
      <AppShell session={null} wide>
        <ListSkeleton rows={6} />
      </AppShell>
    );
  }

  const { session, fiscalYear, totals, cashCheck, attention, verificationQueue, loanRequests, members } = data;
  const pendingLoansCount = loanRequests.filter((r) => r.status === 'pending').length;
  const pendingJoinsCount = members.filter((m) => m.status === 'pending').length;

  return (
    <AppShell session={session} wide>
      <GroupSubNav
        session={session}
        pendingCount={verificationQueue.length}
        pendingLoansCount={pendingLoansCount}
        pendingJoinsCount={pendingJoinsCount}
        onYearChange={reload}
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="title text-[var(--ink)]">{fiscalYear.year} group overview</h1>
            <p className="small text-[var(--ink-muted)]">
              {members.filter((m) => m.status === 'active').length} active members · {totals.totalShareMonths} total share-months
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={`/api/treasurer/export/excel?year=${fiscalYear.year}`}
              className="btn-secondary text-[14px]"
            >
              <FileSpreadsheet className="h-4 w-4 text-[var(--green-700)]" strokeWidth={1.75} />
              Export Excel
            </a>
            <a
              href={`/api/treasurer/export/csv?year=${fiscalYear.year}`}
              className="btn-secondary text-[14px]"
            >
              <Download className="h-4 w-4" strokeWidth={1.75} />
              CSV
            </a>
          </div>
        </div>

        {/* Group KPI Cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Money saved</span>
            <p className="heading mt-1 tabular-nums text-[var(--ink)]">{formatUgx(totals.totalSavings)}</p>
          </div>
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Loans owed</span>
            <p
              className="heading mt-1 tabular-nums"
              style={{ color: totals.totalLoanOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
            >
              {formatUgx(totals.totalLoanOwed)}
            </p>
            <p className="small text-[var(--ink-muted)] tabular-nums">
              Lent out: {formatUgxNumber(totals.totalPrincipalDisbursed)}
            </p>
          </div>
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Pool A (Interest + Fees)</span>
            <p className="heading mt-1 tabular-nums text-[var(--green-700)]">{formatUgx(totals.poolA)}</p>
            <p className="small text-[var(--ink-muted)] tabular-nums">
              Int {formatUgxNumber(totals.totalLoanInterestCharged)} · Fees {formatUgxNumber(totals.totalLateFeesCharged)}
            </p>
          </div>
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Pool B (Net Unit Trust)</span>
            <p className="heading mt-1 tabular-nums text-[var(--green-700)]">{formatUgx(totals.poolB)}</p>
            <p className="small text-[var(--ink-muted)] tabular-nums">
              UT {formatUgxNumber(totals.totalUnitTrustInterest)} − Exp {formatUgxNumber(totals.totalGroupExpenses)}
            </p>
          </div>
          <div className="fs-card col-span-2 p-4 lg:col-span-1">
            <span className="label text-[var(--ink-muted)]">Total share-months</span>
            <p className="heading mt-1 tabular-nums text-[var(--ink)]">{totals.totalShareMonths}</p>
            <p className="small text-[var(--ink-muted)] tabular-nums">
              Rounding diff: {formatUgx(totals.roundingDifferenceToday)}
            </p>
          </div>
        </div>

        {/* Cash Check Card + Attention List */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="fs-card p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="heading text-[var(--ink)]">Cash check</h2>
                <p className="small text-[var(--ink-muted)]">
                  Expected unit trust balance vs statement balance
                </p>
              </div>
              {fiscalYear.status !== 'closed' && (
                <button
                  type="button"
                  onClick={() => {
                    setStatementDate(data.todayIso);
                    setStatementBalInput(
                      cashCheck.statementBalance !== null
                        ? formatUgxNumber(cashCheck.statementBalance)
                        : '',
                    );
                    setBalanceSheetOpen(true);
                  }}
                  className="btn-secondary text-[14px]"
                >
                  Update balance
                </button>
              )}
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3 rounded-[14px] bg-[var(--cream)] p-3.5">
              <div>
                <span className="label text-[var(--ink-muted)]">Expected</span>
                <p className="body-strong mt-1 tabular-nums text-[var(--ink)]">
                  {formatUgxNumber(cashCheck.expectedBalance)}
                </p>
              </div>
              <div>
                <span className="label text-[var(--ink-muted)]">Statement</span>
                <p className="body-strong mt-1 tabular-nums text-[var(--ink)]">
                  {cashCheck.statementBalance !== null
                    ? formatUgxNumber(cashCheck.statementBalance)
                    : 'Not entered'}
                </p>
                {cashCheck.latestStatementDate && (
                  <p className="text-[12px] text-[var(--ink-muted)]">
                    {formatShortDate(cashCheck.latestStatementDate)}
                  </p>
                )}
              </div>
              <div>
                <span className="label text-[var(--ink-muted)]">Difference</span>
                <p
                  className="body-strong mt-1 tabular-nums"
                  style={{
                    color:
                      cashCheck.difference === null
                        ? 'var(--ink-muted)'
                        : cashCheck.difference === 0
                          ? 'var(--green-700)'
                          : 'var(--danger)',
                  }}
                >
                  {cashCheck.difference === null
                    ? '—'
                    : cashCheck.difference === 0
                      ? 'UGX 0 (Matches)'
                      : formatUgx(cashCheck.difference)}
                </p>
              </div>
            </div>
          </section>

          <section className="fs-card p-5">
            <h2 className="heading text-[var(--ink)]">Needs attention</h2>
            {attention.length === 0 ? (
              <div className="mt-3 flex items-center gap-2 text-[var(--green-700)]">
                <CheckCircle2 className="h-5 w-5" strokeWidth={1.75} />
                <span className="body">Everything looks clean right now.</span>
              </div>
            ) : (
              <div className="mt-3 divide-y divide-[var(--line)]">
                {attention.slice(0, 6).map((item, idx) => (
                  <Link
                    key={idx}
                    href={item.href}
                    className="flex items-center justify-between gap-3 py-2.5 hover:text-[var(--green-700)]"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0"
                        style={{
                          color:
                            item.kind === 'negative_payout' || item.kind === 'loan_risk'
                              ? 'var(--danger)'
                              : 'var(--gold-ink)',
                        }}
                        strokeWidth={1.75}
                      />
                      <div className="min-w-0">
                        <p className="body-strong truncate text-[var(--ink)]">{item.title}</p>
                        <p className="small truncate text-[var(--ink-muted)]">{item.detail}</p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" strokeWidth={1.75} />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* All-members Summary Table (full-width on wide screens, horizontal scroll on phones) */}
        <section className="fs-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3.5">
            <h2 className="heading text-[var(--ink)]">Members summary (UGX)</h2>
            <span className="small text-[var(--ink-muted)]">Tap a member to inspect or adjust</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--line)] bg-[var(--cream)]">
                  {(
                    [
                      { key: 'name', label: 'Member', align: 'left' },
                      { key: 'monthlyCommitment', label: 'Commit', align: 'right' },
                      { key: 'savingsTotal', label: 'Savings', align: 'right' },
                      { key: 'loanTotalOwed', label: 'Loan owed', align: 'right' },
                      { key: 'feesOwed', label: 'Fees owed', align: 'right' },
                      { key: 'shareMonths', label: 'Shares', align: 'right' },
                    ] as const
                  ).map((col) => (
                    <th key={col.key} className={`label px-3.5 py-3 text-[var(--ink-muted)] text-${col.align}`}>
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                      >
                        {col.label}
                        <ArrowUpDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    </th>
                  ))}
                  <th className="label px-3.5 py-3 text-right text-[var(--ink-muted)]">Pool A</th>
                  <th className="label px-3.5 py-3 text-right text-[var(--ink-muted)]">Pool B</th>
                  <th className="label px-3.5 py-3 text-right text-[var(--ink-muted)]">
                    <button
                      type="button"
                      onClick={() => toggleSort('payoutProjected')}
                      className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                    >
                      Projected
                      <ArrowUpDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </th>
                  <th className="label px-3.5 py-3 text-right text-[var(--ink-muted)]">
                    <button
                      type="button"
                      onClick={() => toggleSort('payoutClosedToday')}
                      className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                    >
                      If closed today
                      <ArrowUpDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {sortedMembers.map((m) => (
                  <tr key={m.membershipId} className="hover:bg-[var(--green-50)]/40">
                    <td className="px-3.5 py-3">
                      <Link
                        href={`/group/members/${m.membershipId}`}
                        className="body-strong text-[var(--green-700)] hover:underline"
                      >
                        {m.name}
                      </Link>
                      {m.status !== 'active' && (
                        <span className="ml-2">
                          <StatusBadge status={m.status === 'pending' ? 'Pending' : 'Left'} />
                        </span>
                      )}
                    </td>
                    <td className="small px-3.5 py-3 text-right tabular-nums text-[var(--ink-muted)]">
                      {Math.round(m.monthlyCommitment / 1000)}K
                    </td>
                    <td className="body px-3.5 py-3 text-right tabular-nums text-[var(--ink)]">
                      {formatUgxNumber(m.savingsTotal)}
                    </td>
                    <td
                      className="body px-3.5 py-3 text-right tabular-nums"
                      style={{ color: m.loanTotalOwed > 0 ? 'var(--danger)' : 'var(--ink-muted)' }}
                    >
                      {m.loanTotalOwed > 0 ? `−${formatUgxNumber(m.loanTotalOwed)}` : '0'}
                    </td>
                    <td
                      className="body px-3.5 py-3 text-right tabular-nums"
                      style={{ color: m.feesOwed > 0 ? 'var(--danger)' : 'var(--ink-muted)' }}
                    >
                      {m.feesOwed > 0 ? `−${formatUgxNumber(m.feesOwed)}` : '0'}
                    </td>
                    <td className="body px-3.5 py-3 text-right tabular-nums text-[var(--ink)]">
                      {m.shareMonths}
                    </td>
                    <td className="body px-3.5 py-3 text-right tabular-nums text-[var(--green-700)]">
                      {formatUgxNumber(m.poolAShare)}
                    </td>
                    <td className="body px-3.5 py-3 text-right tabular-nums text-[var(--green-700)]">
                      {formatUgxNumber(m.poolBShare)}
                    </td>
                    <td
                      className="body-strong px-3.5 py-3 text-right tabular-nums"
                      style={{ color: m.payoutProjected < 0 ? 'var(--danger)' : 'var(--ink)' }}
                    >
                      {formatUgxNumber(m.payoutProjected)}
                    </td>
                    <td
                      className="body-strong px-3.5 py-3 text-right tabular-nums"
                      style={{ color: m.payoutClosedToday < 0 ? 'var(--danger)' : 'var(--ink)' }}
                    >
                      {formatUgxNumber(m.payoutClosedToday)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[var(--line)] bg-[var(--cream)] font-bold">
                  <td className="body-strong px-3.5 py-3 text-[var(--ink)]">Total</td>
                  <td className="small px-3.5 py-3 text-right tabular-nums text-[var(--ink-muted)]">
                    {Math.round(
                      members.reduce((s, m) => s + m.monthlyCommitment, 0) / 1000,
                    )}
                    K
                  </td>
                  <td className="body-strong px-3.5 py-3 text-right tabular-nums">
                    {formatUgxNumber(totals.totalSavings)}
                  </td>
                  <td className="body-strong px-3.5 py-3 text-right tabular-nums text-[var(--danger)]">
                    {totals.totalLoanOwed > 0 ? `−${formatUgxNumber(totals.totalLoanOwed)}` : '0'}
                  </td>
                  <td className="body-strong px-3.5 py-3 text-right tabular-nums text-[var(--danger)]">
                    {totals.totalLateFeesOwed > 0 ? `−${formatUgxNumber(totals.totalLateFeesOwed)}` : '0'}
                  </td>
                  <td className="body-strong px-3.5 py-3 text-right tabular-nums">
                    {totals.totalShareMonths}
                  </td>
                  <td className="body-strong px-3.5 py-3 text-right tabular-nums text-[var(--green-700)]">
                    {formatUgxNumber(totals.poolA)}
                  </td>
                  <td className="body-strong px-3.5 py-3 text-right tabular-nums text-[var(--green-700)]">
                    {formatUgxNumber(totals.poolB)}
                  </td>
                  <td className="body-strong px-3.5 py-3 text-right tabular-nums">
                    {formatUgxNumber(totals.totalPayoutProjected)}
                  </td>
                  <td className="body-strong px-3.5 py-3 text-right tabular-nums">
                    {formatUgxNumber(totals.totalPayoutRoundedToday)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>

      {/* Update Statement Balance Bottom Sheet */}
      <BottomSheet
        open={balanceSheetOpen}
        onClose={() => setBalanceSheetOpen(false)}
        title="Update statement balance"
        subtitle="Enter the closing balance from your latest unit trust statement."
      >
        <form onSubmit={handleSaveStatementBalance} className="space-y-4">
          <div>
            <label htmlFor="stmt-bal" className="label block text-[var(--ink)]">
              Statement balance (UGX)
            </label>
            <input
              id="stmt-bal"
              type="text"
              inputMode="numeric"
              value={statementBalInput}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '');
                setStatementBalInput(digits ? formatUgxNumber(Number(digits)) : '');
              }}
              className="fs-input mt-1.5 text-right tabular-nums"
              required
            />
          </div>
          <div>
            <label htmlFor="stmt-date" className="label block text-[var(--ink)]">
              Statement date
            </label>
            <input
              id="stmt-date"
              type="date"
              value={statementDate}
              onChange={(e) => setStatementDate(e.target.value)}
              className="fs-input mt-1.5"
              required
            />
          </div>
          <button type="submit" disabled={savingBal} className="btn-primary w-full">
            {savingBal ? 'Saving…' : 'Save balance'}
          </button>
        </form>
      </BottomSheet>
    </AppShell>
  );
}
