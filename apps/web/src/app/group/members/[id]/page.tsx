'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Download,
  RotateCcw,
} from 'lucide-react';
import {
  MONTH_NAMES,
  formatOwedUgx,
  formatShortDate,
  formatUgx,
  formatUgxNumber,
  getMonthShortName,
} from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ListSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useToast } from '@/components/Toast';
import type { AuthSession } from '@/lib/auth';

interface MemberDetailResponse {
  session: AuthSession;
  fiscalYear: { id: string; year: number; status: 'open' | 'closing' | 'closed' };
  member: {
    membershipId: string;
    name: string;
    phone: string;
    email: string | null;
    role: string;
    status: string;
    monthlyCommitment: number;
    nextOfKinName: string | null;
    nextOfKinPhone: string | null;
    closedToday: {
      savingsTotal: number;
      savingsByMonth: Record<number, number>;
      principalOwed: number;
      interestOwed: number;
      loanTotalOwed: number;
      feesOwed: number;
      shareMonths: number;
      poolAShareRounded: number;
      poolBShareRounded: number;
      payoutRounded: number;
    };
    projected: {
      payoutRounded: number;
    };
  };
  ledgerEntries: Array<{
    id: string;
    type: string;
    amount: number;
    effectiveMonth: number;
    sourceType: string;
    reversesEntryId: string | null;
    isReversed: boolean;
    reason: string | null;
    actorName: string;
    createdAt: string;
  }>;
}

export default function MemberDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { showToast } = useToast();

  const [data, setData] = useState<MemberDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [commitSheet, setCommitSheet] = useState(false);
  const [newCommit, setNewCommit] = useState(100_000);

  const [feeSheet, setFeeSheet] = useState<'charge' | 'waive' | null>(null);
  const [feeAmount, setFeeAmount] = useState('5,000');
  const [feeMonth, setFeeMonth] = useState(3);
  const [feeReason, setFeeReason] = useState('');
  const [feeErr, setFeeErr] = useState<string | null>(null);

  const [reverseTarget, setReverseTarget] = useState<MemberDetailResponse['ledgerEntries'][number] | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [confirmReverseOpen, setConfirmReverseOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/treasurer/members/${params.id}`, { cache: 'no-store' });
    if (res.status === 401 || res.status === 403) {
      router.replace('/');
      return;
    }
    if (res.ok) {
      const json = (await res.json()) as MemberDetailResponse;
      setData(json);
      setNewCommit(json.member.monthlyCommitment);
    }
    setLoading(false);
  }, [params.id, router]);

  useEffect(() => {
    load();
  }, [load]);

  const saveCommitment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/treasurer/members/${params.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthlyCommitment: newCommit }),
      });
      if (res.ok) {
        setCommitSheet(false);
        showToast({ message: 'Monthly commitment updated.' });
        await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const submitFeeAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feeSheet) return;
    const amt = Number(feeAmount.replace(/\D/g, ''));
    if (!amt || !feeReason.trim()) {
      setFeeErr('Enter an amount and a short reason.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/treasurer/members/${params.id}/fee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: feeSheet, amount: amt, month: feeMonth, reason: feeReason }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeeErr(json.error ?? 'Could not save fee change.');
        return;
      }
      setFeeSheet(null);
      setFeeReason('');
      setFeeErr(null);
      showToast({ message: feeSheet === 'waive' ? 'Late fee waived.' : 'Late fee added.' });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const executeReversal = async () => {
    if (!reverseTarget) return;
    setBusy(true);
    try {
      const res = await fetch('/api/treasurer/ledger/reverse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entryId: reverseTarget.id, reason: reverseReason }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast({ message: json.error ?? 'Could not reverse entry.', tone: 'danger' });
        return;
      }
      setConfirmReverseOpen(false);
      setReverseTarget(null);
      setReverseReason('');
      showToast({ message: 'Entry reversed. Balances updated.' });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const deactivateMember = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/treasurer/members/${params.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'left' }),
      });
      if (res.ok) {
        showToast({ message: 'Member marked as left mid-year.' });
        await load();
      }
    } finally {
      setBusy(false);
    }
  };

  if (loading || !data) {
    return (
      <AppShell session={null} wide>
        <ListSkeleton rows={5} />
      </AppShell>
    );
  }

  const { session, fiscalYear, member, ledgerEntries } = data;
  const isClosed = fiscalYear.status === 'closed';

  return (
    <AppShell session={session} wide>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Link
              href="/group"
              aria-label="Back to Group Overview"
              className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink)] hover:bg-white"
            >
              <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="title text-[var(--ink)]">{member.name}</h1>
                <StatusBadge status={member.status === 'active' ? 'Active' : member.status === 'pending' ? 'Pending' : 'Left'} />
              </div>
              <p className="small text-[var(--ink-muted)]">
                {member.phone}
                {member.email ? ` · ${member.email}` : ''}
                {member.nextOfKinName ? ` · Next of kin: ${member.nextOfKinName} (${member.nextOfKinPhone ?? ''})` : ''}
              </p>
            </div>
          </div>

          <a
            href={`/api/statements/${fiscalYear.year}/pdf?membershipId=${member.membershipId}`}
            className="btn-secondary text-[14px]"
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
            Statement PDF
          </a>
        </div>

        {/* Summary KPI cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Savings</span>
            <p className="heading mt-1 tabular-nums">{formatUgx(member.closedToday.savingsTotal)}</p>
            <p className="small text-[var(--ink-muted)]">{member.closedToday.shareMonths} share-months</p>
          </div>
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Loan owed</span>
            <p
              className="heading mt-1 tabular-nums"
              style={{ color: member.closedToday.loanTotalOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
            >
              {member.closedToday.loanTotalOwed > 0
                ? formatOwedUgx(member.closedToday.loanTotalOwed)
                : 'UGX 0'}
            </p>
          </div>
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Late fees owed</span>
            <p
              className="heading mt-1 tabular-nums"
              style={{ color: member.closedToday.feesOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
            >
              {member.closedToday.feesOwed > 0 ? formatOwedUgx(member.closedToday.feesOwed) : 'UGX 0'}
            </p>
          </div>
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">If closed today</span>
            <p className="heading mt-1 tabular-nums">{formatUgx(member.closedToday.payoutRounded)}</p>
          </div>
          <div
            className="col-span-2 rounded-[20px] p-4 lg:col-span-1"
            style={{ backgroundColor: 'var(--gold-400)', color: 'var(--ink)' }}
          >
            <span className="label">Projected payout</span>
            <p className="heading mt-1 tabular-nums">{formatUgx(member.projected.payoutRounded)}</p>
          </div>
        </div>

        {/* Treasurer actions bar */}
        {!isClosed && (
          <div className="flex flex-wrap gap-2.5">
            <button type="button" onClick={() => setCommitSheet(true)} className="btn-secondary">
              Edit commitment ({Math.round(member.monthlyCommitment / 1000)}K)
            </button>
            <button
              type="button"
              onClick={() => {
                setFeeSheet('charge');
                setFeeAmount('5,000');
                setFeeErr(null);
              }}
              className="btn-secondary"
            >
              Add late fee
            </button>
            {member.closedToday.feesOwed > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFeeSheet('waive');
                  setFeeAmount(formatUgxNumber(member.closedToday.feesOwed));
                  setFeeErr(null);
                }}
                className="btn-secondary"
              >
                Waive late fee
              </button>
            )}
            {member.status === 'active' && (
              <button
                type="button"
                onClick={deactivateMember}
                disabled={busy}
                className="btn-secondary text-[var(--danger)]"
              >
                Mark left mid-year
              </button>
            )}
          </div>
        )}

        {/* Immutable Ledger with Reversal action (PRD T8) */}
        <section className="fs-card overflow-hidden">
          <div className="border-b border-[var(--line)] px-4 py-3.5">
            <h2 className="heading text-[var(--ink)]">Posted ledger entries</h2>
            <p className="small text-[var(--ink-muted)]">
              Posted entries are never edited or deleted. Reverse an entry with a reason to correct a mistake.
            </p>
          </div>
          <div className="divide-y divide-[var(--line)]">
            {ledgerEntries.length === 0 ? (
              <p className="small p-4 text-[var(--ink-muted)]">No posted entries yet.</p>
            ) : (
              ledgerEntries.map((e) => (
                <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="body-strong capitalize text-[var(--ink)]">
                      {e.type.replace(/_/g, ' ')} · {getMonthShortName(e.effectiveMonth)}
                      {e.reversesEntryId && (
                        <span className="ml-2 label text-[var(--gold-ink)]">(Reversal)</span>
                      )}
                      {e.isReversed && (
                        <span className="ml-2 label text-[var(--ink-muted)]">(Reversed)</span>
                      )}
                    </p>
                    <p className="small text-[var(--ink-muted)]">
                      {formatShortDate(e.createdAt.slice(0, 10))} by {e.actorName}
                      {e.reason ? ` · "${e.reason}"` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className="body-strong tabular-nums"
                      style={{ color: e.amount < 0 ? 'var(--danger)' : 'var(--ink)' }}
                    >
                      {formatUgx(e.amount)}
                    </span>
                    {!isClosed && !e.reversesEntryId && !e.isReversed && (
                      <button
                        type="button"
                        onClick={() => {
                          setReverseTarget(e);
                          setReverseReason('');
                        }}
                        className="btn-secondary text-[13px]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Reverse
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Edit Commitment Sheet */}
      <BottomSheet open={commitSheet} onClose={() => setCommitSheet(false)} title="Monthly commitment">
        <form onSubmit={saveCommitment} className="space-y-4">
          <select
            value={newCommit}
            onChange={(e) => setNewCommit(Number(e.target.value))}
            className="fs-input"
          >
            {[100_000, 200_000, 300_000, 400_000, 500_000, 600_000, 1_000_000].map((v) => (
              <option key={v} value={v}>
                {formatUgx(v)} a month
              </option>
            ))}
          </select>
          <button type="submit" disabled={busy} className="btn-primary w-full">
            Save commitment
          </button>
        </form>
      </BottomSheet>

      {/* Charge / Waive Late Fee Sheet */}
      <BottomSheet
        open={Boolean(feeSheet)}
        onClose={() => setFeeSheet(null)}
        title={feeSheet === 'waive' ? 'Waive late fee' : 'Add late fee'}
      >
        <form onSubmit={submitFeeAction} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label block">Month</label>
              <select
                value={feeMonth}
                onChange={(e) => setFeeMonth(Number(e.target.value))}
                className="fs-input mt-1.5"
              >
                {MONTH_NAMES.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label block">Amount (UGX)</label>
              <input
                type="text"
                inputMode="numeric"
                value={feeAmount}
                onChange={(e) => {
                  const d = e.target.value.replace(/\D/g, '');
                  setFeeAmount(d ? formatUgxNumber(Number(d)) : '');
                }}
                className="fs-input mt-1.5 text-right tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="label block">Reason</label>
            <input
              type="text"
              value={feeReason}
              onChange={(e) => setFeeReason(e.target.value)}
              placeholder="Short reason for the audit trail"
              className="fs-input mt-1.5"
            />
          </div>
          {feeErr && (
            <p className="small flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4" strokeWidth={1.75} />
              <span>{feeErr}</span>
            </p>
          )}
          <button type="submit" disabled={busy} className="btn-primary w-full">
            {feeSheet === 'waive' ? 'Waive late fee' : 'Add late fee'}
          </button>
        </form>
      </BottomSheet>

      {/* Reverse Entry Reason Sheet -> Irreversible Confirm Dialog */}
      <BottomSheet
        open={Boolean(reverseTarget) && !confirmReverseOpen}
        onClose={() => setReverseTarget(null)}
        title="Reverse ledger entry"
        subtitle={
          reverseTarget
            ? `${reverseTarget.type.replace(/_/g, ' ')} · ${formatUgx(reverseTarget.amount)}`
            : ''
        }
      >
        <div className="space-y-4">
          <div>
            <label className="label block text-[var(--ink)]">Reason for reversal</label>
            <textarea
              rows={3}
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="Explain why this posted entry is being reversed"
              className="fs-input mt-1.5"
            />
          </div>
          <button
            type="button"
            disabled={!reverseReason.trim()}
            onClick={() => setConfirmReverseOpen(true)}
            className="btn-danger w-full"
          >
            Continue to reverse
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={confirmReverseOpen}
        tone="danger"
        title="Reverse posted entry"
        description={`This will post a reversal of ${formatUgx(-(reverseTarget?.amount ?? 0))} for ${member.name}. Posted reversals cannot be deleted.`}
        confirmLabel={`Reverse ${formatUgx(reverseTarget?.amount ?? 0)}`}
        busy={busy}
        onConfirm={executeReversal}
        onCancel={() => setConfirmReverseOpen(false)}
      />
    </AppShell>
  );
}
