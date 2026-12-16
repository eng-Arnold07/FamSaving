'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  Clock3,
  Coins,
  HandCoins,
  Plus,
  Receipt,
  WifiOff,
} from 'lucide-react';
import {
  MONTH_NAMES,
  MONTH_SHORT_NAMES,
  formatShortDate,
  formatUgx,
  formatUgxNumber,
  getMonthName,
} from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { ReceiptViewer } from '@/components/ReceiptViewer';
import { ListSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useToast } from '@/components/Toast';
import { listOfflineDeposits, type QueuedOfflineDeposit } from '@/lib/offline';
import { useDashboard, type DashboardData } from '@/lib/use-dashboard';

type TabKey = 'all' | 'savings' | 'fees' | 'loans';

function HistoryInner() {
  const params = useSearchParams();
  const initialTab = (params.get('tab') as TabKey) || 'all';
  const [tab, setTab] = useState<TabKey>(initialTab);
  const { data, loading, reload } = useDashboard();
  const { showToast } = useToast();

  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineDeposit[]>([]);
  const [selectedDeposit, setSelectedDeposit] = useState<DashboardData['deposits'][number] | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);

  useEffect(() => {
    const loadQueue = () => {
      listOfflineDeposits()
        .then(setOfflineQueue)
        .catch(() => setOfflineQueue([]));
    };
    loadQueue();
    window.addEventListener('famsaving:synced', loadQueue);
    return () => window.removeEventListener('famsaving:synced', loadQueue);
  }, []);

  const filteredDeposits = useMemo(() => {
    if (!data) return [];
    return data.deposits.filter((d) => {
      if (d.status === 'withdrawn') return false;
      if (tab === 'all') return true;
      if (tab === 'savings') return d.lines.some((l) => l.type === 'saving');
      if (tab === 'fees') return d.lines.some((l) => l.type === 'late_fee');
      if (tab === 'loans') return d.lines.some((l) => l.type === 'loan_repayment');
      return true;
    });
  }, [data, tab]);

  // Group deposits by month (newest first)
  const groupedDeposits = useMemo(() => {
    const map = new Map<string, DashboardData['deposits']>();
    for (const d of filteredDeposits) {
      const mNum = Number(d.paidOn.slice(5, 7));
      const yNum = d.paidOn.slice(0, 4);
      const label = `${MONTH_NAMES[mNum - 1] ?? ''} ${yNum}`;
      const list = map.get(label) ?? [];
      list.push(d);
      map.set(label, list);
    }
    return Array.from(map.entries());
  }, [filteredDeposits]);

  const handleWithdraw = async (depositId: string) => {
    setWithdrawing(true);
    try {
      const res = await fetch(`/api/deposits/${depositId}/withdraw`, { method: 'POST' });
      if (res.ok) {
        setSelectedDeposit(null);
        await reload();
        showToast({
          message: 'Deposit withdrawn.',
          undoLabel: 'Undo',
          onUndo: async () => {
            await fetch(`/api/deposits/${depositId}/withdraw`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ restore: true }),
            });
            await reload();
          },
        });
      }
    } finally {
      setWithdrawing(false);
    }
  };

  if (loading || !data) {
    return (
      <AppShell session={null}>
        <ListSkeleton rows={5} />
      </AppShell>
    );
  }

  const getDepositTitle = (d: DashboardData['deposits'][number]) => {
    const first = d.lines[0];
    if (!first) return 'Deposit';
    const isForOther = first.beneficiaryMembershipId !== data.session.membershipId;
    const isByOther = d.submittedBy !== data.session.profileId;
    if (first.type === 'saving') {
      const m = first.forMonth ? getMonthName(first.forMonth) : 'Monthly';
      if (isForOther) return `${m} saving for ${first.beneficiaryName}`;
      if (isByOther) return `${m} saving (by ${d.submittedByName})`;
      return `${m} saving`;
    }
    if (first.type === 'loan_repayment') return 'Loan repayment';
    if (first.type === 'late_fee') return 'Late fee payment';
    return first.note || 'Deposit';
  };

  const statusText = (s: string) => {
    if (s === 'verified') return 'Verified';
    if (s === 'rejected') return 'Rejected';
    if (s === 'pending') return 'Pending';
    return 'Withdrawn';
  };

  return (
    <AppShell session={data.session}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="title text-[var(--ink)]">History</h1>
          {data.fiscalYear.status === 'open' && data.session.membershipStatus === 'active' && (
            <Link
              href="/deposit"
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] px-3 text-[15px] font-semibold text-[var(--green-700)] hover:bg-white"
            >
              <Plus className="h-4 w-4" strokeWidth={2} />
              Add
            </Link>
          )}
        </div>

        {/* Filter pills */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          {(
            [
              { key: 'all', label: 'All' },
              { key: 'savings', label: 'Savings' },
              { key: 'fees', label: 'Late fees' },
              { key: 'loans', label: 'Loans' },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className="min-h-[40px] shrink-0 rounded-full px-4 text-[14px] font-semibold transition-colors"
              style={{
                backgroundColor: tab === item.key ? 'var(--green-700)' : 'var(--white)',
                color: tab === item.key ? 'var(--cream)' : 'var(--ink)',
                border: tab === item.key ? '1px solid var(--green-700)' : '1px solid var(--line)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Savings by month grid when viewing Savings */}
        {tab === 'savings' && (
          <div className="fs-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="heading text-[var(--ink)]">{data.fiscalYear.year} months</h2>
              <span className="small text-[var(--ink-muted)]">
                {data.closedToday?.shareMonths ?? 0} shares
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {MONTH_SHORT_NAMES.map((short, idx) => {
                const month = idx + 1;
                const saved = data.closedToday?.savingsByMonth[month] ?? 0;
                const isPending = data.pendingSavingMonths.includes(month);
                const receipt = data.receiptBySavingMonth[month];
                const isDec = month > data.fiscalYear.settings.savingMonths;
                let badge: string | null = null;
                if (saved > 0) badge = 'Verified';
                else if (isPending) badge = 'Pending';
                else if (!isDec && month < data.currentMonth) badge = 'Missed';

                return (
                  <button
                    key={short}
                    type="button"
                    disabled={!receipt}
                    onClick={() => {
                      if (!receipt) return;
                      const dep = data.deposits.find((d) => d.id === receipt.depositId);
                      if (dep) setSelectedDeposit(dep);
                    }}
                    className="rounded-[12px] border border-[var(--line)] bg-[var(--cream)] p-2.5 text-center disabled:opacity-90"
                  >
                    <div className="label text-[var(--ink)]">{short}</div>
                    <div className="small mt-0.5 tabular-nums text-[var(--ink)]">
                      {saved > 0 ? formatUgxNumber(saved) : '—'}
                    </div>
                    <div className="mt-1 flex justify-center">
                      {badge ? (
                        <StatusBadge status={badge} />
                      ) : (
                        <span className="text-[12px] text-[var(--ink-muted)]">
                          {isDec ? 'Payout' : 'Upcoming'}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Late fees summary list when viewing Late fees */}
        {tab === 'fees' && (
          <div className="fs-card divide-y divide-[var(--line)]">
            {data.lateFees.length === 0 ? (
              <p className="body p-5 text-center text-[var(--ink-muted)]">No late fees this year.</p>
            ) : (
              data.lateFees.map((lf) => (
                <div key={lf.month} className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <div className="flex items-center gap-3">
                    <Clock3 className="h-5 w-5 text-[var(--gold-ink)]" strokeWidth={1.75} />
                    <div>
                      <p className="body-strong text-[var(--ink)]">{getMonthName(lf.month)} late fee</p>
                      <p className="small text-[var(--ink-muted)]">
                        Paid {formatUgx(lf.paid)} of {formatUgx(lf.charged)}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p
                      className="body-strong tabular-nums"
                      style={{ color: lf.pending > 0 ? 'var(--danger)' : 'var(--ink)' }}
                    >
                      {lf.pending > 0 ? `−${formatUgxNumber(lf.pending)} owed` : formatUgxNumber(lf.charged)}
                    </p>
                    <div className="mt-1">
                      <StatusBadge status={lf.pending > 0 ? 'Pending' : 'Verified'} />
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Offline queued deposits ("Waiting to send") */}
        {offlineQueue.length > 0 && (
          <section className="space-y-2">
            <h2 className="label px-1 text-[var(--gold-ink)]">Saved on this phone</h2>
            <div className="fs-card divide-y divide-[var(--line)]">
              {offlineQueue.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <div className="flex items-center gap-3">
                    <WifiOff className="h-5 w-5 text-[var(--gold-ink)]" strokeWidth={1.75} />
                    <div>
                      <p className="body-strong text-[var(--ink)]">Deposit ({item.beneficiaryName})</p>
                      <p className="small text-[var(--ink-muted)]">{formatShortDate(item.paidOn)}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="body-strong tabular-nums text-[var(--ink)]">
                      {formatUgxNumber(item.totalAmount)}
                    </p>
                    <div className="mt-1">
                      <StatusBadge status="Waiting to send" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Deposits grouped by month (newest first) */}
        {groupedDeposits.length === 0 && offlineQueue.length === 0 ? (
          <div className="fs-card p-6 text-center">
            <p className="body text-[var(--ink-muted)]">No deposits yet. Add your first receipt.</p>
            {data.fiscalYear.status === 'open' && data.session.membershipStatus === 'active' && (
              <Link href="/deposit" className="btn-primary mt-4 w-full">
                Add deposit
              </Link>
            )}
          </div>
        ) : (
          groupedDeposits.map(([monthLabel, list]) => (
            <section key={monthLabel} className="space-y-2">
              <h2 className="label px-1 text-[var(--ink-muted)]">{monthLabel}</h2>
              <div className="fs-card divide-y divide-[var(--line)]">
                {list.map((d) => {
                  const firstType = d.lines[0]?.type;
                  const RowIcon =
                    firstType === 'loan_repayment'
                      ? HandCoins
                      : firstType === 'late_fee'
                        ? AlertCircle
                        : firstType === 'saving'
                          ? Coins
                          : Receipt;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setSelectedDeposit(d)}
                      className="flex min-h-[68px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--cream)]/60"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                          style={{ backgroundColor: 'var(--cream)', color: 'var(--green-700)' }}
                        >
                          <RowIcon className="h-5 w-5" strokeWidth={1.75} />
                        </span>
                        <div className="min-w-0">
                          <p className="body-strong truncate text-[var(--ink)]">{getDepositTitle(d)}</p>
                          <p className="small text-[var(--ink-muted)]">{formatShortDate(d.paidOn)}</p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="body-strong tabular-nums text-[var(--ink)]">
                          {formatUgxNumber(d.totalAmount)}
                        </p>
                        <div className="mt-1">
                          <StatusBadge status={statusText(d.status)} />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>

      {/* Deposit Detail Bottom Sheet */}
      <BottomSheet
        open={Boolean(selectedDeposit)}
        onClose={() => setSelectedDeposit(null)}
        title={selectedDeposit ? formatUgx(selectedDeposit.totalAmount) : ''}
        subtitle={selectedDeposit ? `Paid on ${formatShortDate(selectedDeposit.paidOn)}` : ''}
      >
        {selectedDeposit && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <StatusBadge status={statusText(selectedDeposit.status)} />
              <span className="small text-[var(--ink-muted)]">
                Sent by {selectedDeposit.submittedByName}
              </span>
            </div>

            {selectedDeposit.rejectReason && (
              <div
                className="rounded-[12px] border p-3"
                style={{ borderColor: 'rgba(180,35,24,0.35)' }}
              >
                <p className="label text-[var(--danger)]">Reason returned</p>
                <p className="body mt-0.5 text-[var(--ink)]">{selectedDeposit.rejectReason}</p>
              </div>
            )}

            <ReceiptViewer url={selectedDeposit.receiptUrl} compact />

            <div className="divide-y divide-[var(--line)] rounded-[14px] border border-[var(--line)] px-3.5">
              {selectedDeposit.lines.map((l) => (
                <div key={l.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="body text-[var(--ink)]">
                      {l.type === 'saving'
                        ? `${l.forMonth ? getMonthName(l.forMonth) : ''} saving`
                        : l.type === 'late_fee'
                          ? `${l.forMonth ? getMonthName(l.forMonth) : ''} late fee`
                          : l.type === 'loan_repayment'
                            ? 'Loan repayment'
                            : l.note || 'Other'}
                    </p>
                    <p className="small text-[var(--ink-muted)]">{l.beneficiaryName}</p>
                  </div>
                  <span className="body-strong tabular-nums text-[var(--ink)]">
                    {formatUgx(l.amount)}
                  </span>
                </div>
              ))}
            </div>

            {selectedDeposit.status === 'rejected' &&
              selectedDeposit.submittedBy === data.session.profileId && (
                <Link href={`/deposit?fix=${selectedDeposit.id}`} className="btn-primary w-full">
                  Fix and resend
                </Link>
              )}

            {selectedDeposit.status === 'pending' &&
              selectedDeposit.submittedBy === data.session.profileId && (
                <div className="flex gap-2.5">
                  <Link
                    href={`/deposit?fix=${selectedDeposit.id}`}
                    className="btn-secondary flex-1"
                  >
                    Edit
                  </Link>
                  <button
                    type="button"
                    disabled={withdrawing}
                    onClick={() => handleWithdraw(selectedDeposit.id)}
                    className="btn-secondary flex-1 text-[var(--danger)]"
                  >
                    {withdrawing ? 'Withdrawing…' : 'Withdraw'}
                  </button>
                </div>
              )}
          </div>
        )}
      </BottomSheet>
    </AppShell>
  );
}

export default function HistoryPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[var(--cream)]" />}>
      <HistoryInner />
    </Suspense>
  );
}
