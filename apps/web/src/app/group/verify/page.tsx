'use client';

import React, { useState } from 'react';
import { AlertCircle, Check, CheckCircle2, ShieldAlert, SlidersHorizontal, X } from 'lucide-react';
import { formatShortDate, formatUgx, getMonthName, type AllocationLine } from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { GroupSubNav } from '@/components/GroupSubNav';
import { ReceiptViewer } from '@/components/ReceiptViewer';
import { ListSkeleton } from '@/components/Skeleton';
import { SplitEditorSheet } from '@/components/SplitEditorSheet';
import { useToast } from '@/components/Toast';
import { useTreasurerOverview, type TreasurerOverviewData } from '@/lib/use-treasurer';

const REJECT_CHIPS = [
  'Photo unclear',
  "Amount doesn't match",
  'Duplicate',
  'Wrong member',
  'Other',
] as const;

export default function VerifyQueuePage() {
  const { data, loading, reload } = useTreasurerOverview();
  const { showToast } = useToast();

  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<TreasurerOverviewData['verificationQueue'][number] | null>(null);
  const [selectedChip, setSelectedChip] = useState<string | null>(null);
  const [otherReason, setOtherReason] = useState('');
  const [rejectErr, setRejectErr] = useState<string | null>(null);

  const [editTarget, setEditTarget] = useState<TreasurerOverviewData['verificationQueue'][number] | null>(null);

  const verifyDeposit = async (depositId: string, editedLines?: AllocationLine[]) => {
    setBusyId(depositId);
    try {
      const res = await fetch(`/api/deposits/${depositId}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editedLines ? { lines: editedLines } : {}),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast({ message: json.error ?? 'Could not verify deposit.', tone: 'danger' });
        return;
      }
      const autoCount = (json.lateFeesAutoCharged ?? []).length;
      showToast({
        message:
          autoCount > 0
            ? 'Deposit verified. A pending late fee was added automatically.'
            : 'Deposit verified and posted.',
      });
      await reload();
    } finally {
      setBusyId(null);
    }
  };

  const submitReject = async (reasonText: string) => {
    if (!rejectTarget) return;
    if (!reasonText.trim()) {
      setRejectErr('Write a short reason.');
      return;
    }
    const targetId = rejectTarget.id;
    setBusyId(targetId);
    try {
      const res = await fetch(`/api/deposits/${targetId}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reasonText.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setRejectErr(json.error ?? 'Could not reject deposit.');
        return;
      }
      setRejectTarget(null);
      setSelectedChip(null);
      setOtherReason('');
      setRejectErr(null);
      await reload();
      showToast({
        message: 'Deposit returned to member.',
        undoLabel: 'Undo',
        onUndo: async () => {
          await fetch(`/api/deposits/${targetId}/reject`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ undo: true }),
          });
          await reload();
        },
      });
    } finally {
      setBusyId(null);
    }
  };

  if (loading || !data) {
    return (
      <AppShell session={null} wide>
        <ListSkeleton rows={4} />
      </AppShell>
    );
  }

  const { session, verificationQueue, loanRequests, members, loans } = data;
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

      <div className="space-y-4">
        <div>
          <h1 className="title text-[var(--ink)]">Verify deposits</h1>
          <p className="small text-[var(--ink-muted)]">
            Oldest receipts first. Check the photo matches the lines, then verify in one tap.
          </p>
        </div>

        {verificationQueue.length === 0 ? (
          <div className="fs-card flex flex-col items-center justify-center p-10 text-center">
            <CheckCircle2 className="h-10 w-10 text-[var(--green-700)]" strokeWidth={1.75} />
            <p className="heading mt-3 text-[var(--ink)]">All caught up</p>
            <p className="small mt-1 text-[var(--ink-muted)]">No receipts are waiting to be checked.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {verificationQueue.map((item) => (
              <article key={item.id} className="fs-card overflow-hidden p-4 md:p-5">
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  {/* Left: Receipt image */}
                  <div>
                    <ReceiptViewer url={item.receiptUrl} alt={`Receipt from ${item.submittedByName}`} />
                  </div>

                  {/* Right: Details, flags, allocation lines & one-tap actions */}
                  <div className="flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h2 className="heading text-[var(--ink)]">{formatUgx(item.totalAmount)}</h2>
                          <p className="small text-[var(--ink-muted)]">
                            Sent by {item.submittedByName} · Paid {formatShortDate(item.paidOn)}
                          </p>
                        </div>
                      </div>

                      {item.flags.length > 0 && (
                        <div
                          className="rounded-[12px] px-3.5 py-2.5 space-y-1"
                          style={{ backgroundColor: 'var(--gold-50)', color: 'var(--gold-ink)' }}
                        >
                          <p className="label">Needs a look</p>
                          {item.flags.map((f, idx) => (
                            <p key={idx} className="small">
                              • {f}
                            </p>
                          ))}
                        </div>
                      )}

                      <div className="divide-y divide-[var(--line)] rounded-[14px] border border-[var(--line)] px-3.5">
                        {item.lines.map((l) => (
                          <div key={l.id} className="flex items-center justify-between py-2.5">
                            <div>
                              <p className="body-strong text-[var(--ink)]">{l.beneficiaryName}</p>
                              <p className="small text-[var(--ink-muted)]">
                                {l.type === 'saving'
                                  ? `${l.forMonth ? getMonthName(l.forMonth) : ''} saving`
                                  : l.type === 'late_fee'
                                    ? `${l.forMonth ? getMonthName(l.forMonth) : ''} late fee`
                                    : l.type === 'loan_repayment'
                                      ? 'Loan repayment'
                                      : l.note || 'Other'}
                              </p>
                            </div>
                            <span className="body-strong tabular-nums text-[var(--ink)]">
                              {formatUgx(l.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Actions or Separation-of-Duties explanation */}
                    {!item.canVerify ? (
                      <div
                        className="flex items-center gap-2 rounded-[12px] border border-[var(--line)] bg-[var(--cream)] px-3.5 py-3 text-[var(--ink-muted)]"
                      >
                        <ShieldAlert className="h-5 w-5 shrink-0 text-[var(--gold-ink)]" strokeWidth={1.75} />
                        <span className="small">
                          Another treasurer must verify a deposit you submitted or receive.
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2.5">
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => verifyDeposit(item.id)}
                          className="btn-primary flex-1"
                        >
                          <Check className="h-5 w-5" strokeWidth={2} />
                          {busyId === item.id ? 'Verifying…' : 'Verify'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => setEditTarget(item)}
                          className="btn-secondary"
                        >
                          <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
                          Change split
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => {
                            setRejectTarget(item);
                            setSelectedChip(null);
                            setOtherReason('');
                            setRejectErr(null);
                          }}
                          className="btn-secondary text-[var(--danger)]"
                        >
                          <X className="h-4 w-4" strokeWidth={1.75} />
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Reject Reason Chips Bottom Sheet (UX §3) */}
      <BottomSheet
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title="Why is this deposit returned?"
        subtitle="The member will see this note and can fix and resend."
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {REJECT_CHIPS.map((chip) => {
              const isOther = chip === 'Other';
              const active = selectedChip === chip;
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    setSelectedChip(chip);
                    setRejectErr(null);
                    if (!isOther) {
                      submitReject(chip);
                    }
                  }}
                  className="min-h-[44px] rounded-full border px-4 text-[15px] font-semibold transition-colors"
                  style={{
                    borderColor: active ? 'var(--danger)' : 'var(--line)',
                    backgroundColor: active ? 'var(--cream)' : 'var(--white)',
                    color: 'var(--ink)',
                  }}
                >
                  {chip}
                </button>
              );
            })}
          </div>

          {selectedChip === 'Other' && (
            <div className="space-y-3 pt-2">
              <textarea
                rows={3}
                value={otherReason}
                onChange={(e) => setOtherReason(e.target.value)}
                placeholder="Tell the member what to fix"
                className="fs-input"
              />
              {rejectErr && (
                <p className="small flex items-center gap-1.5 text-[var(--danger)]">
                  <AlertCircle className="h-4 w-4" strokeWidth={1.75} />
                  <span>{rejectErr}</span>
                </p>
              )}
              <button
                type="button"
                onClick={() => submitReject(otherReason)}
                className="btn-danger w-full"
              >
                Reject deposit
              </button>
            </div>
          )}
        </div>
      </BottomSheet>

      {/* Edit allocation then verify */}
      {editTarget && (
        <SplitEditorSheet
          open={Boolean(editTarget)}
          onClose={() => setEditTarget(null)}
          totalAmount={editTarget.totalAmount}
          initialLines={editTarget.lines.map((l) => ({
            beneficiaryMembershipId: l.beneficiaryMembershipId,
            type: l.type,
            amount: l.amount,
            forMonth: l.forMonth,
            loanId: l.loanId,
            note: l.note,
          }))}
          defaultMembershipId={editTarget.lines[0]?.beneficiaryMembershipId ?? members[0]?.membershipId ?? ''}
          members={members.map((m) => ({ membershipId: m.membershipId, fullName: m.name }))}
          loans={loans
            .filter((l) => l.status === 'active' && l.schedule.totalOwed > 0)
            .map((l) => ({
              id: l.id,
              label: `${l.memberName} (${formatUgx(l.schedule.totalOwed)} owed)`,
            }))}
          saveLabel="Save split and verify"
          onSave={(newLines) => {
            const id = editTarget.id;
            setEditTarget(null);
            verifyDeposit(id, newLines);
          }}
        />
      )}
    </AppShell>
  );
}
