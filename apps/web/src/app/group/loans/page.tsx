'use client';

import React, { useState } from 'react';
import { AlertCircle, AlertTriangle, Camera, ChevronDown, ChevronUp, ShieldAlert } from 'lucide-react';
import {
  formatOwedUgx,
  formatShortDate,
  formatUgx,
  formatUgxNumber,
  getMonthShortName,
} from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { GroupSubNav } from '@/components/GroupSubNav';
import { ReceiptViewer } from '@/components/ReceiptViewer';
import { ListSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useToast } from '@/components/Toast';
import { processReceiptOnDevice } from '@/lib/image';
import { useTreasurerOverview, type TreasurerOverviewData } from '@/lib/use-treasurer';

export default function TreasurerLoansPage() {
  const { data, loading, reload } = useTreasurerOverview();
  const { showToast } = useToast();

  const [declineReq, setDeclineReq] = useState<TreasurerOverviewData['loanRequests'][number] | null>(null);
  const [declineReason, setDeclineReason] = useState('');

  // Record payout sheet + confirm dialog (irreversible!)
  const [payoutReq, setPayoutReq] = useState<TreasurerOverviewData['loanRequests'][number] | null>(null);
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutDate, setPayoutDate] = useState('');
  const [payoutReceipt, setPayoutReceipt] = useState<File | null>(null);
  const [payoutErr, setPayoutErr] = useState<string | null>(null);
  const [confirmPayoutOpen, setConfirmPayoutOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Direct repayment sheet
  const [repayLoan, setRepayLoan] = useState<TreasurerOverviewData['loans'][number] | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayDate, setRepayDate] = useState('');
  const [repayErr, setRepayErr] = useState<string | null>(null);

  const [expandedLoanId, setExpandedLoanId] = useState<string | null>(null);

  const decideRequest = async (id: string, decision: 'approved' | 'declined', reason?: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/loans/${id}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast({ message: json.error ?? 'Could not update request.', tone: 'danger' });
        return;
      }
      setDeclineReq(null);
      setDeclineReason('');
      showToast({ message: decision === 'approved' ? 'Loan approved.' : 'Loan request declined.' });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const executeDisbursement = async () => {
    if (!payoutReq || !payoutReceipt) return;
    const digits = payoutAmount.replace(/\D/g, '');
    const amount = Number(digits);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('amount', String(amount));
      form.append('disbursedOn', payoutDate);
      form.append('receipt', payoutReceipt);
      const res = await fetch(`/api/loans/${payoutReq.id}/disburse`, {
        method: 'POST',
        body: form,
      });
      const json = await res.json();
      if (!res.ok) {
        setConfirmPayoutOpen(false);
        setPayoutErr(json.error ?? 'Could not record payout.');
        return;
      }
      setConfirmPayoutOpen(false);
      setPayoutReq(null);
      setPayoutReceipt(null);
      showToast({ message: `Loan payout of ${formatUgx(amount)} recorded.` });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const submitRepayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayLoan) return;
    const amount = Number(repayAmount.replace(/\D/g, ''));
    if (!amount) {
      setRepayErr('Enter the repayment amount.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/loans/${repayLoan.id}/repay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, paidOn: repayDate }),
      });
      const json = await res.json();
      if (!res.ok) {
        setRepayErr(json.error ?? 'Could not record repayment.');
        return;
      }
      setRepayLoan(null);
      setRepayAmount('');
      setRepayErr(null);
      showToast({ message: 'Loan repayment recorded.' });
      await reload();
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

  const { session, fiscalYear, loanRequests, loans, verificationQueue, members } = data;
  const pendingReqs = loanRequests.filter((r) => r.status === 'pending');
  const approvedReqs = loanRequests.filter((r) => r.status === 'approved');

  return (
    <AppShell session={session} wide>
      <GroupSubNav
        session={session}
        pendingCount={verificationQueue.length}
        pendingLoansCount={pendingReqs.length}
        pendingJoinsCount={members.filter((m) => m.status === 'pending').length}
        onYearChange={reload}
      />

      <div className="space-y-6">
        <h1 className="title text-[var(--ink)]">Loans admin</h1>

        {/* 1. Pending Loan Requests */}
        {pendingReqs.length > 0 && (
          <section className="space-y-3">
            <h2 className="heading text-[var(--ink)]">Pending requests ({pendingReqs.length})</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {pendingReqs.map((req) => (
                <div key={req.id} className="fs-card p-4 space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="heading text-[var(--ink)]">{req.memberName}</p>
                      <p className="title mt-0.5 tabular-nums text-[var(--green-700)]">
                        {formatUgx(req.amount)}
                      </p>
                    </div>
                    <StatusBadge status="Pending" />
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-[12px] bg-[var(--cream)] p-3 small">
                    <div>
                      <span className="text-[var(--ink-muted)] block">Limit left</span>
                      <strong className="tabular-nums">{formatUgxNumber(req.borrowing.availableLimit)}</strong>
                    </div>
                    <div>
                      <span className="text-[var(--ink-muted)] block">Saved to date</span>
                      <strong className="tabular-nums">{formatUgxNumber(req.savingsToDate)}</strong>
                    </div>
                    <div>
                      <span className="text-[var(--ink-muted)] block">Current loan</span>
                      <strong className="tabular-nums">{formatUgxNumber(req.currentLoanOwed)}</strong>
                    </div>
                  </div>

                  {req.exceedsRemainingSavings && (
                    <div
                      className="flex items-start gap-2 rounded-[12px] px-3 py-2.5 small"
                      style={{ backgroundColor: 'var(--gold-50)', color: 'var(--gold-ink)' }}
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>
                        Exceeds remaining expected savings ({formatUgx(req.borrowing.remainingExpectedSavings)}) by November.
                      </span>
                    </div>
                  )}

                  {!req.canDecide ? (
                    <div className="flex items-center gap-2 rounded-[12px] bg-[var(--cream)] px-3 py-2.5 small text-[var(--ink-muted)]">
                      <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--gold-ink)]" strokeWidth={1.75} />
                      <span>Another treasurer must approve your own loan request.</span>
                    </div>
                  ) : (
                    <div className="flex gap-2.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => decideRequest(req.id, 'approved')}
                        className="btn-primary flex-1"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setDeclineReq(req);
                          setDeclineReason('');
                        }}
                        className="btn-secondary flex-1 text-[var(--danger)]"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 2. Approved awaiting transfer payout */}
        {approvedReqs.length > 0 && (
          <section className="space-y-3">
            <h2 className="heading text-[var(--ink)]">Ready for payout ({approvedReqs.length})</h2>
            <div className="fs-card divide-y divide-[var(--line)]">
              {approvedReqs.map((req) => (
                <div key={req.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <p className="body-strong text-[var(--ink)]">
                      {req.memberName} · {formatUgx(req.amount)}
                    </p>
                    <p className="small text-[var(--ink-muted)]">
                      Approved by {req.decidedByName ?? 'Treasurer'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!req.canDecide}
                    onClick={() => {
                      setPayoutReq(req);
                      setPayoutAmount(formatUgxNumber(req.amount));
                      setPayoutDate(data.todayIso);
                      setPayoutReceipt(null);
                      setPayoutErr(null);
                    }}
                    className="btn-primary"
                  >
                    Record payout
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 3. Active & Repaid Loan Schedules */}
        <section className="space-y-3">
          <h2 className="heading text-[var(--ink)]">Loan schedules ({loans.length})</h2>
          {loans.length === 0 ? (
            <div className="fs-card p-6 text-center body text-[var(--ink-muted)]">
              No loans paid out in {fiscalYear.year}.
            </div>
          ) : (
            <div className="space-y-3">
              {loans.map((loan) => {
                const expanded = expandedLoanId === loan.id;
                return (
                  <div key={loan.id} className="fs-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="heading text-[var(--ink)]">{loan.memberName}</p>
                          <StatusBadge status={loan.schedule.totalOwed === 0 ? 'Repaid' : 'Active'} />
                        </div>
                        <p className="small text-[var(--ink-muted)] tabular-nums">
                          Principal {formatUgx(loan.principal)} · Paid out {formatShortDate(loan.disbursedOn)} · Interest charged {formatUgx(loan.schedule.totalInterestCharged)}
                        </p>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <p
                            className="body-strong tabular-nums"
                            style={{ color: loan.schedule.totalOwed > 0 ? 'var(--danger)' : 'var(--green-700)' }}
                          >
                            {loan.schedule.totalOwed > 0
                              ? formatOwedUgx(loan.schedule.totalOwed)
                              : 'Repaid'}
                          </p>
                        </div>
                        {loan.schedule.totalOwed > 0 && fiscalYear.status !== 'closed' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRepayLoan(loan);
                              setRepayAmount('');
                              setRepayDate(data.todayIso);
                              setRepayErr(null);
                            }}
                            className="btn-secondary text-[14px]"
                          >
                            Record repayment
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedLoanId(expanded ? null : loan.id)}
                          aria-label={expanded ? 'Hide schedule' : 'Show schedule'}
                          className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-[var(--cream)]"
                        >
                          {expanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="border-t border-[var(--line)] bg-[var(--cream)]/50 p-4 space-y-4">
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[640px] border-collapse text-right text-[14px] tabular-nums">
                            <thead>
                              <tr className="border-b border-[var(--line)] text-[var(--ink-muted)]">
                                <th className="py-2 text-left">Month</th>
                                <th className="py-2">Opening</th>
                                <th className="py-2">Disbursed</th>
                                <th className="py-2">Interest</th>
                                <th className="py-2">Paid</th>
                                <th className="py-2">Closing Prin.</th>
                                <th className="py-2">Closing Int.</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--line)]">
                              {loan.schedule.months.map((r) => (
                                <tr key={r.month}>
                                  <td className="py-2 text-left font-semibold">{getMonthShortName(r.month)}</td>
                                  <td className="py-2">{formatUgxNumber(r.openingPrincipal)}</td>
                                  <td className="py-2">{r.disbursement > 0 ? formatUgxNumber(r.disbursement) : '—'}</td>
                                  <td className="py-2">{formatUgxNumber(r.interestCharged)}</td>
                                  <td className="py-2 text-[var(--green-700)]">
                                    {r.repaymentTotal > 0 ? formatUgxNumber(r.repaymentTotal) : '—'}
                                  </td>
                                  <td className="py-2 font-semibold">{formatUgxNumber(r.closingPrincipal)}</td>
                                  <td className="py-2">{formatUgxNumber(r.closingInterestOwed)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {loan.disbursementReceiptUrl && (
                          <div className="max-w-sm">
                            <ReceiptViewer url={loan.disbursementReceiptUrl} alt="Loan transfer receipt" compact />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Decline Loan Sheet */}
      <BottomSheet
        open={Boolean(declineReq)}
        onClose={() => setDeclineReq(null)}
        title="Decline loan request"
      >
        <div className="space-y-4">
          <textarea
            rows={3}
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
            placeholder="Short reason for declining"
            className="fs-input"
          />
          <button
            type="button"
            disabled={busy || !declineReason.trim()}
            onClick={() => declineReq && decideRequest(declineReq.id, 'declined', declineReason)}
            className="btn-danger w-full"
          >
            Decline request
          </button>
        </div>
      </BottomSheet>

      {/* Record Loan Payout Sheet — UX §3 strict fields: Amount, Date, Transfer receipt photo */}
      <BottomSheet
        open={Boolean(payoutReq)}
        onClose={() => setPayoutReq(null)}
        title={`Record payout for ${payoutReq?.memberName ?? ''}`}
      >
        <div className="space-y-4">
          <div>
            <label className="label block text-[var(--ink)]">Amount (UGX)</label>
            <input
              type="text"
              inputMode="numeric"
              value={payoutAmount}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '');
                setPayoutAmount(digits ? formatUgxNumber(Number(digits)) : '');
              }}
              className="fs-input mt-1.5 text-right tabular-nums"
            />
          </div>
          <div>
            <label className="label block text-[var(--ink)]">Date</label>
            <input
              type="date"
              value={payoutDate}
              onChange={(e) => setPayoutDate(e.target.value)}
              className="fs-input mt-1.5"
            />
          </div>
          <div>
            <label className="label block text-[var(--ink)]">Transfer receipt photo</label>
            <label className="mt-1.5 flex min-h-[84px] cursor-pointer items-center justify-center gap-2 rounded-[14px] border-2 border-dashed border-[var(--line)] bg-[var(--cream)] px-4 py-4 font-semibold text-[var(--green-700)]">
              <Camera className="h-5 w-5" strokeWidth={1.75} />
              <span>{payoutReceipt ? payoutReceipt.name : 'Upload transfer receipt'}</span>
              <input
                type="file"
                accept="image/*,application/pdf"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    const p = await processReceiptOnDevice(f);
                    setPayoutReceipt(p.file);
                    setPayoutErr(null);
                  }
                }}
              />
            </label>
          </div>
          {payoutErr && (
            <p className="small flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{payoutErr}</span>
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              const amt = Number(payoutAmount.replace(/\D/g, ''));
              if (!amt) {
                setPayoutErr('Enter the payout amount.');
                return;
              }
              if (!payoutReceipt) {
                setPayoutErr('Add a photo of the transfer receipt.');
                return;
              }
              setPayoutErr(null);
              setConfirmPayoutOpen(true);
            }}
            className="btn-primary w-full"
          >
            Continue
          </button>
        </div>
      </BottomSheet>

      {/* Irreversible Loan Payout Confirm Dialog (UX §7) */}
      <ConfirmDialog
        open={confirmPayoutOpen}
        title="Record loan payout"
        description={`Confirm recording ${formatUgx(Number(payoutAmount.replace(/\D/g, '') || 0))} paid out to ${payoutReq?.memberName ?? ''}. Interest starts accruing this month.`}
        confirmLabel={`Record UGX ${payoutAmount} payout`}
        busy={busy}
        onConfirm={executeDisbursement}
        onCancel={() => setConfirmPayoutOpen(false)}
      />

      {/* Record Repayment Sheet */}
      <BottomSheet
        open={Boolean(repayLoan)}
        onClose={() => setRepayLoan(null)}
        title={`Record repayment for ${repayLoan?.memberName ?? ''}`}
        subtitle={repayLoan ? `Balance owed: ${formatUgx(repayLoan.schedule.totalOwed)}` : ''}
      >
        <form onSubmit={submitRepayment} className="space-y-4">
          <div>
            <label className="label block text-[var(--ink)]">Amount (UGX)</label>
            <input
              type="text"
              inputMode="numeric"
              value={repayAmount}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '');
                setRepayAmount(digits ? formatUgxNumber(Number(digits)) : '');
              }}
              className="fs-input mt-1.5 text-right tabular-nums"
            />
          </div>
          <div>
            <label className="label block text-[var(--ink)]">Date</label>
            <input
              type="date"
              value={repayDate}
              onChange={(e) => setRepayDate(e.target.value)}
              className="fs-input mt-1.5"
            />
          </div>
          {repayErr && (
            <p className="small flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{repayErr}</span>
            </p>
          )}
          <button type="submit" disabled={busy} className="btn-primary w-full">
            {busy ? 'Saving…' : 'Record repayment'}
          </button>
        </form>
      </BottomSheet>
    </AppShell>
  );
}
