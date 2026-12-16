'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Download } from 'lucide-react';
import { formatOwedUgx, formatShortDate, formatUgx } from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { HomeSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useDashboard } from '@/lib/use-dashboard';

export default function StatementPage() {
  const { data, loading } = useDashboard();

  if (loading || !data) {
    return (
      <AppShell session={null}>
        <HomeSkeleton />
      </AppShell>
    );
  }

  const { session, fiscalYear, closedToday, projected } = data;
  const isClosed = fiscalYear.status === 'closed';
  const summary = isClosed ? closedToday : projected;

  return (
    <AppShell session={session}>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link
              href="/me"
              aria-label="Back to Me"
              className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink)] hover:bg-white"
            >
              <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
            </Link>
            <div>
              <h1 className="title text-[var(--ink)]">{fiscalYear.year} statement</h1>
            </div>
          </div>
          <StatusBadge status={isClosed ? 'Closed' : 'Pending'} />
        </div>

        {summary && (
          <>
            <div
              className="rounded-[20px] p-5"
              style={{ backgroundColor: 'var(--gold-400)', color: 'var(--ink)' }}
            >
              <span className="label text-[var(--ink)]">
                {isClosed ? 'Final year-end payout' : 'Projected year-end payout'}
              </span>
              <p
                className="amount-hero mt-1"
                style={{ color: summary.payoutRounded < 0 ? 'var(--danger)' : 'var(--ink)' }}
              >
                {formatUgx(summary.payoutRounded)}
              </p>
              <p className="small mt-1 text-[var(--ink)]/80 tabular-nums">
                Exact before rounding: {formatUgx(summary.payoutExact)}
              </p>
            </div>

            <div className="fs-card divide-y divide-[var(--line)] px-4">
              <div className="flex items-center justify-between py-3.5">
                <span className="body text-[var(--ink)]">Savings credited</span>
                <span className="body-strong tabular-nums">{formatUgx(summary.savingsTotal)}</span>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <span className="body text-[var(--ink)]">Loan principal owed</span>
                <span
                  className="body-strong tabular-nums"
                  style={{ color: summary.principalOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
                >
                  {summary.principalOwed > 0 ? formatOwedUgx(summary.principalOwed) : 'UGX 0'}
                </span>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <span className="body text-[var(--ink)]">Loan interest owed</span>
                <span
                  className="body-strong tabular-nums"
                  style={{ color: summary.interestOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
                >
                  {summary.interestOwed > 0 ? formatOwedUgx(summary.interestOwed) : 'UGX 0'}
                </span>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <span className="body text-[var(--ink)]">Late fees owed</span>
                <span
                  className="body-strong tabular-nums"
                  style={{ color: summary.feesOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
                >
                  {summary.feesOwed > 0 ? formatOwedUgx(summary.feesOwed) : 'UGX 0'}
                </span>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <span className="body text-[var(--ink)]">Your share of loan interest and fees</span>
                <span className="body-strong tabular-nums text-[var(--green-700)]">
                  {formatUgx(summary.poolAShare)}
                </span>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <span className="body text-[var(--ink)]">Your share of unit trust interest</span>
                <span className="body-strong tabular-nums text-[var(--green-700)]">
                  {formatUgx(summary.poolBShare)}
                </span>
              </div>
              <div className="flex items-center justify-between py-4">
                <span className="heading text-[var(--ink)]">Payout</span>
                <span
                  className="heading tabular-nums"
                  style={{ color: summary.payoutRounded < 0 ? 'var(--danger)' : 'var(--ink)' }}
                >
                  {formatUgx(summary.payoutRounded)}
                </span>
              </div>
            </div>

            {isClosed && (
              <div className="fs-card p-4 small text-[var(--ink-muted)] space-y-1">
                <p className="body-strong text-[var(--green-700)]">
                  Signed off {fiscalYear.closedAt ? `on ${formatShortDate(fiscalYear.closedAt.slice(0, 10))}` : ''}
                </p>
                <p>
                  Prepared by {fiscalYear.closedByName ?? 'Treasurer'} · Approved by{' '}
                  {fiscalYear.approvedByName ?? 'Second Treasurer'}
                </p>
              </div>
            )}

            <a
              href={`/api/statements/${fiscalYear.year}/pdf`}
              className="btn-primary w-full"
            >
              <Download className="h-5 w-5" strokeWidth={1.75} />
              Download PDF statement
            </a>
          </>
        )}
      </div>
    </AppShell>
  );
}
