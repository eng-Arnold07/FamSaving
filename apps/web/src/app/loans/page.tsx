'use client';

import React, { useMemo, useRef, useState } from 'react';
import { AlertCircle, ChevronRight, HandCoins } from 'lucide-react';
import {
  estimateLoanCost,
  formatOwedUgx,
  formatShortDate,
  formatUgx,
  formatUgxNumber,
  getMonthShortName,
} from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { InfoSheetButton } from '@/components/InfoSheetButton';
import { ReceiptViewer } from '@/components/ReceiptViewer';
import { ListSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useToast } from '@/components/Toast';
import { useDashboard, type DashboardData } from '@/lib/use-dashboard';

export default function LoansPage() {
  const { data, loading, reload } = useDashboard();
  const { showToast } = useToast();

  const [requestOpen, setRequestOpen] = useState(false);
  const [amountInput, setAmountInput] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [selectedLoan, setSelectedLoan] = useState<DashboardData['loans'][number] | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  const numericAmount = useMemo(() => {
    const digits = amountInput.replace(/\D/g, '');
    return digits ? Number(digits) : 0;
  }, [amountInput]);

  const costEstimate = useMemo(() => {
    if (!data || numericAmount <= 0) return null;
    return estimateLoanCost(numericAmount, data.currentMonth, data.fiscalYear.settings);
  }, [data, numericAmount]);

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    if (numericAmount <= 0) {
      setAmountError('Enter the amount you want to borrow.');
      amountRef.current?.focus();
      return;
    }
    if (numericAmount > data.borrowing.availableLimit) {
      setAmountError(`You can borrow up to ${formatUgxNumber(data.borrowing.availableLimit)}.`);
      amountRef.current?.focus();
      return;
    }

    setAmountError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/loans/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: numericAmount }),
      });
      const json = await res.json();
      if (!res.ok) {
        setAmountError(json.error ?? 'Could not send request.');
        amountRef.current?.focus();
        return;
      }
      setRequestOpen(false);
      setAmountInput('');
      showToast({ message: 'Loan request sent to treasurers.' });
      await reload();
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !data) {
    return (
      <AppShell session={null}>
        <ListSkeleton rows={4} />
      </AppShell>
    );
  }

  const { borrowing, loans, loanRequests, closedToday, fiscalYear } = data;
  const totalLoanOwed = closedToday?.loanTotalOwed ?? 0;

  return (
    <AppShell session={data.session}>
      <div className="space-y-4">
        <h1 className="title text-[var(--ink)]">Loans</h1>

        {/* Borrowing limit & balance summary card */}
        <div className="fs-card p-5">
          <div className="flex items-center justify-between">
            <span className="label text-[var(--ink-muted)]">You can borrow up to</span>
            <InfoSheetButton
              title="How loans work"
              body="Loans earn 2% interest each month on the principal still owed, from the month paid out until November. Repayments clear interest first, then principal."
            />
          </div>
          <p className="title mt-1 tabular-nums text-[var(--ink)]">
            {formatUgx(borrowing.availableLimit)}
          </p>
          {totalLoanOwed > 0 && (
            <p className="body-strong mt-2 tabular-nums text-[var(--danger)]">
              {formatOwedUgx(totalLoanOwed)} on current loans
            </p>
          )}

          {fiscalYear.status === 'open' && data.session.membershipStatus === 'active' && (
            <button
              type="button"
              onClick={() => {
                setAmountError(null);
                setRequestOpen(true);
              }}
              className="btn-primary mt-4 w-full"
            >
              Request loan
            </button>
          )}
        </div>

        {/* Pending / recent loan requests */}
        {loanRequests.filter((r) => r.status !== 'disbursed').length > 0 && (
          <section className="space-y-2">
            <h2 className="label px-1 text-[var(--ink-muted)]">Requests</h2>
            <div className="fs-card divide-y divide-[var(--line)]">
              {loanRequests
                .filter((r) => r.status !== 'disbursed')
                .map((req) => (
                  <div key={req.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                    <div>
                      <p className="body-strong tabular-nums text-[var(--ink)]">
                        {formatUgx(req.amount)}
                      </p>
                      <p className="small text-[var(--ink-muted)]">
                        {req.declineReason ?? formatShortDate(req.createdAt.slice(0, 10))}
                      </p>
                    </div>
                    <StatusBadge
                      status={
                        req.status === 'approved'
                          ? 'Approved'
                          : req.status === 'declined'
                            ? 'Declined'
                            : 'Pending'
                      }
                    />
                  </div>
                ))}
            </div>
          </section>
        )}

        {/* Active and repaid loans */}
        <section className="space-y-2">
          <h2 className="label px-1 text-[var(--ink-muted)]">Your loans</h2>
          {loans.length === 0 ? (
            <div className="fs-card p-6 text-center">
              <p className="body text-[var(--ink-muted)]">
                No loans this year. Borrow up to {formatUgx(borrowing.availableLimit)}.
              </p>
            </div>
          ) : (
            <div className="fs-card divide-y divide-[var(--line)]">
              {loans.map((loan) => (
                <button
                  key={loan.id}
                  type="button"
                  onClick={() => setSelectedLoan(loan)}
                  className="flex min-h-[72px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[var(--cream)]/60"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                      style={{ backgroundColor: 'var(--cream)', color: 'var(--green-700)' }}
                    >
                      <HandCoins className="h-5 w-5" strokeWidth={1.75} />
                    </span>
                    <div>
                      <p className="body-strong tabular-nums text-[var(--ink)]">
                        {formatUgx(loan.principal)}
                      </p>
                      <p className="small text-[var(--ink-muted)]">
                        Paid out {formatShortDate(loan.disbursedOn)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-right">
                    <div>
                      <p
                        className="body-strong tabular-nums"
                        style={{ color: loan.schedule.totalOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
                      >
                        {loan.schedule.totalOwed > 0
                          ? formatOwedUgx(loan.schedule.totalOwed)
                          : 'UGX 0'}
                      </p>
                      <div className="mt-1">
                        <StatusBadge status={loan.schedule.totalOwed === 0 ? 'Repaid' : 'Active'} />
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.75} />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Request Loan Bottom Sheet — UX §3: Amount ONLY with limit & live cost line */}
      <BottomSheet
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        title="Request loan"
        subtitle={`You can borrow up to ${formatUgx(borrowing.availableLimit)}`}
      >
        <form onSubmit={handleRequestSubmit} noValidate className="space-y-4">
          <div>
            <label htmlFor="loan-amount" className="label block text-[var(--ink)]">
              Amount
            </label>
            <div className="mt-1.5 flex items-stretch">
              <span className="flex items-center rounded-l-[12px] border border-r-0 border-[var(--line)] bg-[var(--cream)] px-3.5 text-[15px] font-semibold text-[var(--ink-muted)]">
                UGX
              </span>
              <input
                ref={amountRef}
                id="loan-amount"
                type="text"
                inputMode="numeric"
                placeholder="500,000"
                value={amountInput}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '');
                  setAmountInput(digits ? formatUgxNumber(Number(digits)) : '');
                }}
                onBlur={() => {
                  if (numericAmount > borrowing.availableLimit) {
                    setAmountError(
                      `You can borrow up to ${formatUgxNumber(borrowing.availableLimit)}.`,
                    );
                  } else {
                    setAmountError(null);
                  }
                }}
                className={`fs-input rounded-l-none text-right text-[20px] font-bold tabular-nums ${
                  amountError ? 'fs-input-error' : ''
                }`}
              />
            </div>

            {amountError ? (
              <p role="alert" className="small mt-1.5 flex items-center gap-1.5 text-[var(--danger)]">
                <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>{amountError}</span>
              </p>
            ) : costEstimate && numericAmount > 0 ? (
              <p className="small mt-1.5 font-medium text-[var(--green-700)]">
                Interest {formatUgxNumber(costEstimate.monthlyInterest)} a month · about{' '}
                {formatUgxNumber(costEstimate.totalInterestIfUnpaidUntilNov)} if repaid in November
              </p>
            ) : (
              <p className="small mt-1.5 text-[var(--ink-muted)]">
                {fiscalYear.settings.loanRateMonthlyBps / 100}% interest a month until November
              </p>
            )}
          </div>

          <button type="submit" disabled={submitting} className="btn-primary w-full">
            {submitting ? 'Sending…' : 'Send request'}
          </button>
        </form>
      </BottomSheet>

      {/* Loan Month-by-Month Schedule Bottom Sheet (list of rows for phone clarity) */}
      <BottomSheet
        open={Boolean(selectedLoan)}
        onClose={() => setSelectedLoan(null)}
        title={selectedLoan ? `${formatUgx(selectedLoan.principal)} loan` : ''}
        subtitle={
          selectedLoan
            ? `Paid out ${formatShortDate(selectedLoan.disbursedOn)} · Balance ${formatUgx(selectedLoan.schedule.totalOwed)}`
            : ''
        }
      >
        {selectedLoan && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-[12px] bg-[var(--cream)] p-3">
                <span className="label text-[var(--ink-muted)]">Principal owed</span>
                <p
                  className="body-strong mt-0.5 tabular-nums"
                  style={{ color: selectedLoan.schedule.principalOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
                >
                  {formatUgx(selectedLoan.schedule.principalOwed)}
                </p>
              </div>
              <div className="rounded-[12px] bg-[var(--cream)] p-3">
                <span className="label text-[var(--ink-muted)]">Interest owed</span>
                <p
                  className="body-strong mt-0.5 tabular-nums"
                  style={{ color: selectedLoan.schedule.interestOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
                >
                  {formatUgx(selectedLoan.schedule.interestOwed)}
                </p>
              </div>
            </div>

            {selectedLoan.disbursementReceiptUrl && (
              <ReceiptViewer url={selectedLoan.disbursementReceiptUrl} alt="Transfer receipt" compact />
            )}

            <div className="space-y-2">
              <h3 className="label text-[var(--ink-muted)]">Month-by-month schedule</h3>
              <div className="divide-y divide-[var(--line)] rounded-[14px] border border-[var(--line)]">
                {selectedLoan.schedule.months.map((row) => (
                  <div key={row.month} className="flex items-center justify-between px-3.5 py-2.5">
                    <div>
                      <p className="body-strong text-[var(--ink)]">
                        {getMonthShortName(row.month)} {fiscalYear.year}
                      </p>
                      <p className="small text-[var(--ink-muted)] tabular-nums">
                        Interest +{formatUgxNumber(row.interestCharged)}
                        {row.repaymentTotal > 0 ? ` · Paid ${formatUgxNumber(row.repaymentTotal)}` : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="body-strong tabular-nums text-[var(--ink)]">
                        {formatUgxNumber(row.closingTotalOwed)}
                      </p>
                      <p className="small text-[var(--ink-muted)]">balance</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </BottomSheet>
    </AppShell>
  );
}
