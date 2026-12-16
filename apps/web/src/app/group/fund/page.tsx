'use client';

import React, { useState } from 'react';
import { AlertCircle, Camera, Plus } from 'lucide-react';
import { formatShortDate, formatUgx, formatUgxNumber } from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { GroupSubNav } from '@/components/GroupSubNav';
import { ReceiptViewer } from '@/components/ReceiptViewer';
import { ListSkeleton } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import { processReceiptOnDevice } from '@/lib/image';
import { useTreasurerOverview } from '@/lib/use-treasurer';

const EXPENSE_TYPES = [
  { key: 'withdraw_fee', label: 'Withdraw fee' },
  { key: 'transport', label: 'Transport' },
  { key: 'other', label: 'Other' },
] as const;

export default function FundPage() {
  const { data, loading, reload } = useTreasurerOverview();
  const { showToast } = useToast();

  // Unit trust interest sheet (UX §3: Amount, Statement date, Statement photo (optional))
  const [utOpen, setUtOpen] = useState(false);
  const [utAmount, setUtAmount] = useState('');
  const [utDate, setUtDate] = useState('');
  const [utFile, setUtFile] = useState<File | null>(null);
  const [utErr, setUtErr] = useState<string | null>(null);

  // Expense sheet (UX §3: Amount, Type chips, Date)
  const [expOpen, setExpOpen] = useState(false);
  const [expAmount, setExpAmount] = useState('');
  const [expCategory, setExpCategory] = useState<'withdraw_fee' | 'transport' | 'other'>('withdraw_fee');
  const [expDate, setExpDate] = useState('');
  const [expNote, setExpNote] = useState('');
  const [expErr, setExpErr] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const submitUnitTrust = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(utAmount.replace(/\D/g, ''));
    if (!amount) {
      setUtErr('Enter the unit trust interest amount.');
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('interestAmount', String(amount));
      form.append('periodEnd', utDate);
      if (utFile) form.append('statement', utFile);
      const res = await fetch('/api/treasurer/unit-trust', { method: 'POST', body: form });
      const json = await res.json();
      if (!res.ok) {
        setUtErr(json.error ?? 'Could not save statement.');
        return;
      }
      setUtOpen(false);
      setUtAmount('');
      setUtFile(null);
      setUtErr(null);
      showToast({ message: `Unit trust interest of ${formatUgx(amount)} recorded.` });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(expAmount.replace(/\D/g, ''));
    if (!amount) {
      setExpErr('Enter the expense amount.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/treasurer/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount,
          category: expCategory,
          spentOn: expDate,
          note: expCategory === 'other' ? expNote.trim() : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setExpErr(json.error ?? 'Could not save expense.');
        return;
      }
      setExpOpen(false);
      setExpAmount('');
      setExpNote('');
      setExpErr(null);
      showToast({ message: `Expense of ${formatUgx(amount)} recorded.` });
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

  const { session, fiscalYear, totals, cashCheck, unitTrustStatements, expenses, verificationQueue, loanRequests, members } = data;
  const isClosed = fiscalYear.status === 'closed';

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
          <div>
            <h1 className="title text-[var(--ink)]">Unit trust &amp; expenses</h1>
            <p className="small text-[var(--ink-muted)]">
              Net unit trust income (Pool B): <strong className="text-[var(--green-700)]">{formatUgx(totals.poolB)}</strong>
            </p>
          </div>
          {!isClosed && (
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setUtDate(data.todayIso);
                  setUtErr(null);
                  setUtOpen(true);
                }}
                className="btn-primary"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                Add unit trust interest
              </button>
              <button
                type="button"
                onClick={() => {
                  setExpDate(data.todayIso);
                  setExpErr(null);
                  setExpOpen(true);
                }}
                className="btn-secondary"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                Add expense
              </button>
            </div>
          )}
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Unit trust interest</span>
            <p className="heading mt-1 tabular-nums text-[var(--green-700)]">
              {formatUgx(totals.totalUnitTrustInterest)}
            </p>
          </div>
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Group expenses</span>
            <p className="heading mt-1 tabular-nums text-[var(--danger)]">
              {totals.totalGroupExpenses > 0 ? `−${formatUgxNumber(totals.totalGroupExpenses)}` : 'UGX 0'}
            </p>
          </div>
          <div className="fs-card p-4">
            <span className="label text-[var(--ink-muted)]">Expected account balance</span>
            <p className="heading mt-1 tabular-nums text-[var(--ink)]">
              {formatUgx(cashCheck.expectedBalance)}
            </p>
          </div>
        </div>

        {/* Two columns: Unit trust statements + Expenses */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="fs-card p-4">
            <h2 className="heading text-[var(--ink)]">Unit trust statements</h2>
            <div className="mt-3 divide-y divide-[var(--line)]">
              {unitTrustStatements.length === 0 ? (
                <p className="small py-4 text-[var(--ink-muted)]">No unit trust statements recorded yet.</p>
              ) : (
                unitTrustStatements.map((u) => (
                  <div key={u.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="body-strong text-[var(--ink)]">
                        {formatShortDate(u.periodEnd)}
                      </p>
                      <p className="small text-[var(--ink-muted)] tabular-nums">
                        {u.closingBalance !== null
                          ? `Statement balance: ${formatUgx(u.closingBalance)}`
                          : 'Interest entry'}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="body-strong tabular-nums text-[var(--green-700)]">
                        {u.interestAmount > 0 ? `+${formatUgxNumber(u.interestAmount)}` : 'Balance check'}
                      </p>
                      {u.statementUrl && (
                        <button
                          type="button"
                          onClick={() => setPreviewUrl(u.statementUrl)}
                          className="small font-semibold text-[var(--green-700)] hover:underline"
                        >
                          View statement
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="fs-card p-4">
            <h2 className="heading text-[var(--ink)]">Group expenses</h2>
            <div className="mt-3 divide-y divide-[var(--line)]">
              {expenses.length === 0 ? (
                <p className="small py-4 text-[var(--ink-muted)]">No expenses recorded yet.</p>
              ) : (
                expenses.map((e) => (
                  <div key={e.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="body-strong text-[var(--ink)]">
                        {e.category === 'withdraw_fee'
                          ? 'Withdraw fee'
                          : e.category === 'transport'
                            ? 'Transport'
                            : e.note || 'Other expense'}
                      </p>
                      <p className="small text-[var(--ink-muted)]">{formatShortDate(e.spentOn)}</p>
                    </div>
                    <p className="body-strong tabular-nums text-[var(--danger)]">
                      −{formatUgxNumber(e.amount)}
                    </p>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Add Unit Trust Interest Sheet (UX §3 strict fields) */}
      <BottomSheet open={utOpen} onClose={() => setUtOpen(false)} title="Add unit trust interest">
        <form onSubmit={submitUnitTrust} className="space-y-4">
          <div>
            <label htmlFor="ut-amt" className="label block text-[var(--ink)]">Amount (UGX)</label>
            <input
              id="ut-amt"
              type="text"
              inputMode="numeric"
              value={utAmount}
              onChange={(e) => {
                const d = e.target.value.replace(/\D/g, '');
                setUtAmount(d ? formatUgxNumber(Number(d)) : '');
              }}
              className="fs-input mt-1.5 text-right tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="ut-date" className="label block text-[var(--ink)]">Statement date</label>
            <input
              id="ut-date"
              type="date"
              value={utDate}
              onChange={(e) => setUtDate(e.target.value)}
              className="fs-input mt-1.5"
            />
          </div>
          <div>
            <label className="label block text-[var(--ink)]">Statement photo (optional)</label>
            <label className="mt-1.5 flex min-h-[56px] cursor-pointer items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--line)] bg-[var(--cream)] px-3 py-3 font-semibold text-[var(--green-700)]">
              <Camera className="h-4 w-4" strokeWidth={1.75} />
              <span>{utFile ? utFile.name : 'Add statement photo or PDF'}</span>
              <input
                type="file"
                accept="image/*,application/pdf"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    const p = await processReceiptOnDevice(f);
                    setUtFile(p.file);
                  }
                }}
              />
            </label>
          </div>
          {utErr && (
            <p className="small flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4" strokeWidth={1.75} />
              <span>{utErr}</span>
            </p>
          )}
          <button type="submit" disabled={busy} className="btn-primary w-full">
            {busy ? 'Saving…' : 'Save interest'}
          </button>
        </form>
      </BottomSheet>

      {/* Add Expense Sheet (UX §3 strict fields: Amount, Type chips, Date) */}
      <BottomSheet open={expOpen} onClose={() => setExpOpen(false)} title="Add expense">
        <form onSubmit={submitExpense} className="space-y-4">
          <div>
            <label htmlFor="exp-amt" className="label block text-[var(--ink)]">Amount (UGX)</label>
            <input
              id="exp-amt"
              type="text"
              inputMode="numeric"
              value={expAmount}
              onChange={(e) => {
                const d = e.target.value.replace(/\D/g, '');
                setExpAmount(d ? formatUgxNumber(Number(d)) : '');
              }}
              className="fs-input mt-1.5 text-right tabular-nums"
            />
          </div>
          <div>
            <span className="label block text-[var(--ink)]">Type</span>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {EXPENSE_TYPES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setExpCategory(t.key)}
                  className="min-h-[44px] rounded-full border px-4 text-[15px] font-semibold"
                  style={{
                    backgroundColor: expCategory === t.key ? 'var(--green-700)' : 'var(--white)',
                    color: expCategory === t.key ? 'var(--cream)' : 'var(--ink)',
                    borderColor: expCategory === t.key ? 'var(--green-700)' : 'var(--line)',
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          {expCategory === 'other' && (
            <div>
              <label htmlFor="exp-note" className="label block text-[var(--ink)]">Note (optional)</label>
              <input
                id="exp-note"
                type="text"
                value={expNote}
                onChange={(e) => setExpNote(e.target.value)}
                className="fs-input mt-1.5"
              />
            </div>
          )}
          <div>
            <label htmlFor="exp-date" className="label block text-[var(--ink)]">Date</label>
            <input
              id="exp-date"
              type="date"
              value={expDate}
              onChange={(e) => setExpDate(e.target.value)}
              className="fs-input mt-1.5"
            />
          </div>
          {expErr && (
            <p className="small flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4" strokeWidth={1.75} />
              <span>{expErr}</span>
            </p>
          )}
          <button type="submit" disabled={busy} className="btn-primary w-full">
            {busy ? 'Saving…' : 'Save expense'}
          </button>
        </form>
      </BottomSheet>

      <BottomSheet
        open={Boolean(previewUrl)}
        onClose={() => setPreviewUrl(null)}
        title="Unit trust statement"
      >
        {previewUrl && <ReceiptViewer url={previewUrl} alt="Unit trust statement" />}
      </BottomSheet>
    </AppShell>
  );
}
