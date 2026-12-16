'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Lock,
  Play,
  ShieldCheck,
} from 'lucide-react';
import { formatShortDate, formatUgx, formatUgxNumber } from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { GroupSubNav } from '@/components/GroupSubNav';
import { ListSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useToast } from '@/components/Toast';
import { useTreasurerOverview } from '@/lib/use-treasurer';

interface AuditItem {
  id: string;
  action: string;
  entity: string;
  actorName: string;
  at: string;
  summary: string;
}

export default function SettingsAndClosePage() {
  const { data, loading, reload } = useTreasurerOverview();
  const { showToast } = useToast();

  // Year settings state
  const [shareUnit, setShareUnit] = useState(100_000);
  const [minCommitment, setMinCommitment] = useState(100_000);
  const [savingMonths, setSavingMonths] = useState(11);
  const [deadlineDay, setDeadlineDay] = useState(0);
  const [lateFeePerShare, setLateFeePerShare] = useState(5_000);
  const [loanRatePct, setLoanRatePct] = useState('2');
  const [loanLimitMultiplier, setLoanLimitMultiplier] = useState(10);
  const [roundingUnit, setRoundingUnit] = useState(100);
  const [carryNegativeBalance, setCarryNegativeBalance] = useState(false);

  const [auditEntries, setAuditEntries] = useState<AuditItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  useEffect(() => {
    if (!data) return;
    const s = data.fiscalYear.settings;
    setShareUnit(s.shareUnit);
    setMinCommitment(s.minCommitment);
    setSavingMonths(s.savingMonths);
    setDeadlineDay(s.deadlineDay);
    setLateFeePerShare(s.lateFeePerShare);
    setLoanRatePct(String(s.loanRateMonthlyBps / 100));
    setLoanLimitMultiplier(s.loanLimitMultiplier);
    setRoundingUnit(s.roundingUnit);
    setCarryNegativeBalance(s.carryNegativeBalance);
  }, [data]);

  useEffect(() => {
    fetch('/api/treasurer/audit', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { entries: [] }))
      .then((d) => setAuditEntries(d.entries ?? []))
      .catch(() => undefined);
  }, [data]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/treasurer/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shareUnit,
          minCommitment,
          savingMonths,
          deadlineDay,
          lateFeePerShare,
          loanRateMonthlyBps: Math.round(Number(loanRatePct) * 100),
          loanLimitMultiplier,
          roundingUnit,
          carryNegativeBalance,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast({ message: json.error ?? 'Could not save settings.', tone: 'danger' });
        return;
      }
      showToast({ message: `${data?.fiscalYear.year} settings saved.` });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const runInterestJob = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/treasurer/jobs/interest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      showToast({ message: json.message ?? json.error ?? 'Done.' });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const runRemindersJob = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/treasurer/jobs/reminders', { method: 'POST' });
      const json = await res.json();
      showToast({
        message: res.ok
          ? `Sent ${json.sent} saving reminder${json.sent === 1 ? '' : 's'}.`
          : json.error ?? 'Could not send reminders.',
      });
    } finally {
      setBusy(false);
    }
  };

  const startOrRefreshClose = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/treasurer/close', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        showToast({ message: json.error ?? 'Cannot start close yet.', tone: 'danger' });
        return;
      }
      showToast({ message: 'Year-end draft calculated. Ready for second treasurer approval.' });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const approveClose = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/treasurer/close/approve', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        setConfirmCloseOpen(false);
        showToast({ message: json.error ?? 'Could not close year.', tone: 'danger' });
        return;
      }
      setConfirmCloseOpen(false);
      showToast({ message: `${data?.fiscalYear.year} is now closed and locked. Statements are final.` });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const settleMemberPayout = async (membershipId: string, remaining: number, name: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/treasurer/close/settle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ membershipId, amount: remaining }),
      });
      if (res.ok) {
        showToast({ message: `Recorded payout settlement for ${name}.` });
        await reload();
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

  const { session, fiscalYear, totals, cashCheck, verificationQueue, loanRequests, members } = data;
  const isClosed = fiscalYear.status === 'closed';
  const isClosing = fiscalYear.status === 'closing';
  const closeStep = isClosed ? 4 : isClosing ? 3 : verificationQueue.length === 0 ? 2 : 1;
  const canSecondApprove =
    isClosing && fiscalYear.closedById && fiscalYear.closedById !== session.profileId;

  return (
    <AppShell session={session} wide>
      <GroupSubNav
        session={session}
        pendingCount={verificationQueue.length}
        pendingLoansCount={loanRequests.filter((r) => r.status === 'pending').length}
        pendingJoinsCount={members.filter((m) => m.status === 'pending').length}
        onYearChange={reload}
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="title text-[var(--ink)]">{fiscalYear.year} close &amp; settings</h1>
          <StatusBadge
            status={isClosed ? 'Closed' : isClosing ? 'Pending' : 'Active'}
          />
        </div>

        {/* YEAR-END CLOSE WIZARD (Step counter 1 of 4 .. 4 of 4 per UX §5) */}
        <section className="fs-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="label text-[var(--green-700)]">Step {closeStep} of 4 · Year-end close</span>
              <h2 className="heading text-[var(--ink)]">Reconciliation &amp; close {fiscalYear.year}</h2>
            </div>
            {!isClosed && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={runInterestJob}
                  className="btn-secondary text-[14px]"
                >
                  <Play className="h-4 w-4 text-[var(--green-700)]" strokeWidth={1.75} />
                  Run interest job
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={runRemindersJob}
                  className="btn-secondary text-[14px]"
                >
                  <Bell className="h-4 w-4" strokeWidth={1.75} />
                  Send reminders
                </button>
              </div>
            )}
          </div>

          {verificationQueue.length > 0 && !isClosed && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border p-4"
              style={{ borderColor: 'rgba(180,35,24,0.35)' }}
            >
              <div className="flex items-center gap-2.5 text-[var(--danger)]">
                <AlertCircle className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                <span className="body-strong">
                  Close is blocked while {verificationQueue.length} deposit
                  {verificationQueue.length === 1 ? ' is' : 's are'} still pending verification.
                </span>
              </div>
              <Link href="/group/verify" className="btn-secondary text-[14px]">
                Go to verify queue
              </Link>
            </div>
          )}

          {/* Reconciliation Snapshot + Cash Check + Rounding Difference */}
          <div className="grid grid-cols-2 gap-3 rounded-[14px] bg-[var(--cream)] p-4 lg:grid-cols-4">
            <div>
              <span className="label text-[var(--ink-muted)]">Exact payout total</span>
              <p className="body-strong mt-0.5 tabular-nums">{formatUgx(totals.totalPayoutExactToday)}</p>
            </div>
            <div>
              <span className="label text-[var(--ink-muted)]">Rounded payout total</span>
              <p className="body-strong mt-0.5 tabular-nums">{formatUgx(totals.totalPayoutRoundedToday)}</p>
            </div>
            <div>
              <span className="label text-[var(--ink-muted)]">Rounding difference</span>
              <p className="body-strong mt-0.5 tabular-nums text-[var(--green-700)]">
                {formatUgx(totals.roundingDifferenceToday)}
              </p>
            </div>
            <div>
              <span className="label text-[var(--ink-muted)]">Cash check diff</span>
              <p
                className="body-strong mt-0.5 tabular-nums"
                style={{
                  color:
                    cashCheck.difference === 0
                      ? 'var(--green-700)'
                      : cashCheck.difference === null
                        ? 'var(--ink-muted)'
                        : 'var(--danger)',
                }}
              >
                {cashCheck.difference === null
                  ? 'No balance entered'
                  : formatUgx(cashCheck.difference)}
              </p>
            </div>
          </div>

          {/* Step actions */}
          {!isClosed && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy || verificationQueue.length > 0}
                onClick={startOrRefreshClose}
                className={isClosing ? 'btn-secondary' : 'btn-primary'}
              >
                {isClosing ? 'Re-run draft figures' : `Prepare ${fiscalYear.year} close draft`}
              </button>

              {isClosing && (
                <>
                  {canSecondApprove ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmCloseOpen(true)}
                      className="btn-primary"
                    >
                      <CheckCircle2 className="h-5 w-5" strokeWidth={1.75} />
                      Approve &amp; close {fiscalYear.year}
                    </button>
                  ) : (
                    <span className="small rounded-[10px] bg-[var(--gold-50)] px-3.5 py-2 font-semibold text-[var(--gold-ink)]">
                      Prepared by {fiscalYear.closedByName}. Waiting for a second treasurer to approve and lock {fiscalYear.year}.
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          {/* Step 4: Payout Settlement list when closed */}
          {isClosed && (
            <div className="space-y-3 pt-2">
              <div className="flex items-center gap-2 text-[var(--green-700)]">
                <Lock className="h-4 w-4" strokeWidth={1.75} />
                <span className="body-strong">
                  Closed {fiscalYear.closedAt ? formatShortDate(fiscalYear.closedAt.slice(0, 10)) : ''} · Prepared by {fiscalYear.closedByName} · Approved by {fiscalYear.approvedByName}
                </span>
              </div>
              <div className="divide-y divide-[var(--line)] rounded-[14px] border border-[var(--line)]">
                {members.map((m) => {
                  const remaining = m.payoutClosedToday - m.settledAmount;
                  const settled = remaining === 0;
                  return (
                    <div key={m.membershipId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <p className="body-strong text-[var(--ink)]">{m.name}</p>
                        <p className="small text-[var(--ink-muted)] tabular-nums">
                          Payout: {formatUgx(m.payoutClosedToday)} · Settled: {formatUgx(m.settledAmount)}
                        </p>
                      </div>
                      {settled ? (
                        <StatusBadge status="Verified" />
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => settleMemberPayout(m.membershipId, remaining, m.name)}
                          className="btn-secondary text-[14px]"
                        >
                          {remaining < 0
                            ? `Record pay-in ${formatUgx(Math.abs(remaining))}`
                            : `Mark paid ${formatUgx(remaining)}`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* FISCAL YEAR SETTINGS (PRD T6 — locked when closed) */}
        <form onSubmit={saveSettings} className="fs-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="heading text-[var(--ink)]">{fiscalYear.year} rules &amp; settings</h2>
              <p className="small text-[var(--ink-muted)]">
                {isClosed
                  ? 'Settings are locked because this year is closed.'
                  : 'Every rule is saved per year so past years stay reproducible.'}
              </p>
            </div>
            {isClosed && <Lock className="h-5 w-5 text-[var(--ink-muted)]" strokeWidth={1.75} />}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="label block">Share unit (UGX)</label>
              <input
                type="number"
                disabled={isClosed}
                value={shareUnit}
                onChange={(e) => setShareUnit(Number(e.target.value))}
                className="fs-input mt-1.5 tabular-nums"
              />
            </div>
            <div>
              <label className="label block">Min commitment (UGX)</label>
              <input
                type="number"
                disabled={isClosed}
                value={minCommitment}
                onChange={(e) => setMinCommitment(Number(e.target.value))}
                className="fs-input mt-1.5 tabular-nums"
              />
            </div>
            <div>
              <label className="label block">Saving months (Jan–Nov)</label>
              <input
                type="number"
                min={1}
                max={12}
                disabled={isClosed}
                value={savingMonths}
                onChange={(e) => setSavingMonths(Number(e.target.value))}
                className="fs-input mt-1.5 tabular-nums"
              />
            </div>
            <div>
              <label className="label block">Deadline day (0 = end of month)</label>
              <input
                type="number"
                min={0}
                max={31}
                disabled={isClosed}
                value={deadlineDay}
                onChange={(e) => setDeadlineDay(Number(e.target.value))}
                className="fs-input mt-1.5 tabular-nums"
              />
            </div>
            <div>
              <label className="label block">Late fee per share (UGX)</label>
              <input
                type="number"
                disabled={isClosed}
                value={lateFeePerShare}
                onChange={(e) => setLateFeePerShare(Number(e.target.value))}
                className="fs-input mt-1.5 tabular-nums"
              />
            </div>
            <div>
              <label className="label block">Loan interest (% / month)</label>
              <input
                type="number"
                step="0.25"
                disabled={isClosed}
                value={loanRatePct}
                onChange={(e) => setLoanRatePct(e.target.value)}
                className="fs-input mt-1.5 tabular-nums"
              />
            </div>
            <div>
              <label className="label block">Loan limit multiplier</label>
              <input
                type="number"
                min={1}
                disabled={isClosed}
                value={loanLimitMultiplier}
                onChange={(e) => setLoanLimitMultiplier(Number(e.target.value))}
                className="fs-input mt-1.5 tabular-nums"
              />
            </div>
            <div>
              <label className="label block">Payout rounding (UGX)</label>
              <input
                type="number"
                disabled={isClosed}
                value={roundingUnit}
                onChange={(e) => setRoundingUnit(Number(e.target.value))}
                className="fs-input mt-1.5 tabular-nums"
              />
            </div>
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              disabled={isClosed}
              checked={carryNegativeBalance}
              onChange={(e) => setCarryNegativeBalance(e.target.checked)}
              className="h-5 w-5 accent-[var(--green-700)]"
            />
            <span className="body text-[var(--ink)]">
              Carry negative year-end balances into next year (off = settle in December)
            </span>
          </label>

          {!isClosed && (
            <button type="submit" disabled={busy} className="btn-primary">
              {busy ? 'Saving…' : 'Save settings'}
            </button>
          )}
        </form>

        {/* GROUP AUDIT LOG */}
        <section className="fs-card p-5">
          <h2 className="heading inline-flex items-center gap-2 text-[var(--ink)]">
            <ShieldCheck className="h-5 w-5 text-[var(--green-700)]" strokeWidth={1.75} />
            Group audit log
          </h2>
          <div className="mt-3 divide-y divide-[var(--line)]">
            {auditEntries.slice(0, 20).map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="body-strong text-[var(--ink)]">{a.actorName}</span>{' '}
                  <span className="small capitalize text-[var(--ink-muted)]">
                    {a.action} {a.entity.replace(/_/g, ' ')}
                    {a.summary ? ` · ${a.summary}` : ''}
                  </span>
                </div>
                <span className="small text-[var(--ink-muted)] tabular-nums">
                  {formatShortDate(a.at.slice(0, 10))}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Irreversible Year-End Close Confirm Dialog (UX §7: button repeats "Close 2027") */}
      <ConfirmDialog
        open={confirmCloseOpen}
        title={`Close ${fiscalYear.year}`}
        description={`Closing ${fiscalYear.year} locks all settings and balances, finalizes payouts totaling ${formatUgx(totals.totalPayoutRoundedToday)}, and sends final PDF statements to every member.`}
        confirmLabel={`Close ${fiscalYear.year}`}
        busy={busy}
        onConfirm={approveClose}
        onCancel={() => setConfirmCloseOpen(false)}
      />
    </AppShell>
  );
}
