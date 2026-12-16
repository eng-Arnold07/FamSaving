'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Plus,
} from 'lucide-react';
import {
  MONTH_SHORT_NAMES,
  formatOwedUgx,
  formatUgx,
  formatUgxNumber,
} from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { InfoSheetButton } from '@/components/InfoSheetButton';
import { HomeSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useDashboard } from '@/lib/use-dashboard';

export default function HomePage() {
  const { data, loading, error } = useDashboard();
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [breakdownView, setBreakdownView] = useState<'projected' | 'today'>('projected');
  const [savingsSheetOpen, setSavingsSheetOpen] = useState(false);
  const [profitsSheetOpen, setProfitsSheetOpen] = useState(false);

  if (loading || !data) {
    return (
      <AppShell session={null}>
        {error ? (
          <div className="fs-card p-5 text-center">
            <p className="body text-[var(--danger)]">{error}</p>
          </div>
        ) : (
          <HomeSkeleton />
        )}
      </AppShell>
    );
  }

  const { session, fiscalYear, closedToday, projected, statusLine, rejectedDeposits } = data;
  const isClosed = fiscalYear.status === 'closed';
  const heroPayout = isClosed
    ? closedToday?.payoutRounded ?? 0
    : projected?.payoutRounded ?? 0;
  const todayPayout = closedToday?.payoutRounded ?? 0;
  const activeBreakdown = breakdownView === 'projected' && !isClosed ? projected : closedToday;

  const firstRejected = rejectedDeposits[0] ?? null;

  return (
    <AppShell session={session}>
      <div className="flex min-h-[calc(100dvh-148px)] flex-col justify-between gap-4">
        <div className="space-y-4">
          {/* Pending join approval notice */}
          {session.membershipStatus === 'pending' && (
            <div
              className="rounded-[16px] border px-4 py-3"
              style={{
                backgroundColor: 'var(--gold-50)',
                borderColor: 'rgba(122, 82, 0, 0.25)',
                color: 'var(--gold-ink)',
              }}
            >
              <p className="body-strong">Waiting for approval</p>
              <p className="small mt-0.5">
                A treasurer will approve your join soon. You can add deposits once approved.
              </p>
            </div>
          )}

          {/* Rejected deposit banner at the top of Home per UX §6 */}
          {firstRejected && (
            <div
              className="rounded-[16px] border bg-white p-3.5"
              style={{ borderColor: 'rgba(180, 35, 24, 0.4)' }}
              role="alert"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--danger)]"
                  strokeWidth={1.75}
                />
                <div className="min-w-0 flex-1">
                  <p className="body-strong text-[var(--danger)]">
                    Deposit of {formatUgx(firstRejected.totalAmount)} needs fixing
                  </p>
                  <p className="small mt-0.5 text-[var(--ink-muted)]">
                    {firstRejected.rejectReason ?? 'Check the receipt and send again.'}
                  </p>
                  <Link
                    href={`/deposit?fix=${firstRejected.id}`}
                    className="btn-secondary mt-2.5 w-full text-[15px]"
                  >
                    Fix and resend
                  </Link>
                </div>
              </div>
            </div>
          )}

          {/* 1. Gold Hero Payout Card — answers "how much will I get?" with no scroll and no tap */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              setBreakdownView(isClosed ? 'today' : 'projected');
              setBreakdownOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setBreakdownView(isClosed ? 'today' : 'projected');
                setBreakdownOpen(true);
              }
            }}
            className="w-full cursor-pointer rounded-[20px] p-5 text-left transition-transform active:scale-[0.995]"
            style={{ backgroundColor: 'var(--gold-400)', color: 'var(--ink)' }}
            aria-label="Open year-end payout breakdown"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <span className="label text-[var(--ink)]">
                  {isClosed ? `Final ${fiscalYear.year} payout` : 'Projected payout · Estimate'}
                </span>
                <InfoSheetButton
                  onGold
                  title="Projected payout"
                  ariaLabel="Explain projected payout"
                  body="An estimate assuming active members keep saving on time until November, loans keep earning monthly interest with no extra repayments, and unit trust income continues at its current monthly average."
                />
              </div>
              <ChevronRight className="h-5 w-5 text-[var(--ink)]/70" strokeWidth={1.75} />
            </div>

            <div
              className="amount-hero mt-1.5"
              style={{ color: heroPayout < 0 ? 'var(--danger)' : 'var(--ink)' }}
            >
              {formatUgx(heroPayout)}
            </div>

            {!isClosed ? (
              <p className="small mt-2 font-medium text-[var(--ink)]/80 tabular-nums">
                If we closed today: {formatUgx(todayPayout)}
              </p>
            ) : (
              <p className="small mt-2 font-medium text-[var(--ink)]/80">
                Closed {fiscalYear.year} · Tap to view breakdown
              </p>
            )}
          </div>

          {/* 2. One status line (paired with icon — never color alone) */}
          <div className="flex items-center gap-2 px-1">
            {statusLine.tone === 'ok' && (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--green-700)]" strokeWidth={1.75} />
            )}
            {statusLine.tone === 'due' && (
              <Clock className="h-5 w-5 shrink-0 text-[var(--gold-ink)]" strokeWidth={1.75} />
            )}
            {statusLine.tone === 'late' && (
              <AlertCircle className="h-5 w-5 shrink-0 text-[var(--danger)]" strokeWidth={1.75} />
            )}
            <span
              className="body-strong"
              style={{
                color:
                  statusLine.tone === 'late'
                    ? 'var(--danger)'
                    : statusLine.tone === 'due'
                      ? 'var(--gold-ink)'
                      : 'var(--green-700)',
              }}
            >
              {statusLine.text}
            </span>
          </div>

          {/* 3. Three small tiles: Saved · Owed · Your share of profits */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => setSavingsSheetOpen(true)}
              className="fs-card flex min-h-[84px] flex-col justify-between p-3 text-left transition-colors hover:border-[var(--green-700)]"
            >
              <span className="label text-[var(--ink-muted)]">Saved</span>
              <span className="body-strong tabular-nums text-[var(--ink)]">
                {formatUgxNumber(closedToday?.savingsTotal ?? 0)}
              </span>
            </button>

            <Link
              href="/loans"
              className="fs-card flex min-h-[84px] flex-col justify-between p-3 text-left transition-colors hover:border-[var(--green-700)]"
            >
              <span className="label text-[var(--ink-muted)]">Owed</span>
              <span
                className="body-strong tabular-nums"
                style={{
                  color: (closedToday?.totalOwed ?? 0) > 0 ? 'var(--danger)' : 'var(--ink)',
                }}
              >
                {(closedToday?.totalOwed ?? 0) > 0
                  ? `−${formatUgxNumber(closedToday!.totalOwed)}`
                  : '0'}
              </span>
            </Link>

            <button
              type="button"
              onClick={() => setProfitsSheetOpen(true)}
              className="fs-card flex min-h-[84px] flex-col justify-between p-3 text-left transition-colors hover:border-[var(--green-700)]"
            >
              <span className="label text-[var(--ink-muted)]">Your share of profits</span>
              <span className="body-strong tabular-nums text-[var(--green-700)]">
                {formatUgxNumber(
                  isClosed
                    ? closedToday?.totalProfitsShare ?? 0
                    : projected?.totalProfitsShare ?? 0,
                )}
              </span>
            </button>
          </div>
        </div>

        {/* 4. Full-width primary action in thumb zone */}
        <div className="pt-2">
          {!isClosed && session.membershipStatus === 'active' ? (
            <Link href="/deposit" className="btn-primary w-full">
              <Plus className="h-5 w-5" strokeWidth={2} />
              Add deposit
            </Link>
          ) : isClosed ? (
            <Link href="/statement" className="btn-primary w-full">
              View {fiscalYear.year} statement
            </Link>
          ) : null}
        </div>
      </div>

      {/* Payout Breakdown Bottom Sheet — exact PRD order, plain member wording */}
      <BottomSheet
        open={breakdownOpen}
        onClose={() => setBreakdownOpen(false)}
        title="Payout breakdown"
        subtitle={
          breakdownView === 'projected' && !isClosed
            ? `Estimated for end of ${fiscalYear.year}`
            : isClosed
              ? `Final ${fiscalYear.year} figures`
              : 'If the group closed today'
        }
      >
        {!isClosed && (
          <div className="mb-4 grid grid-cols-2 rounded-[12px] bg-[var(--cream)] p-1">
            <button
              type="button"
              onClick={() => setBreakdownView('projected')}
              className={`min-h-[40px] rounded-[9px] text-[14px] font-semibold transition-colors ${
                breakdownView === 'projected'
                  ? 'bg-white text-[var(--ink)] shadow-xs'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              Projected
            </button>
            <button
              type="button"
              onClick={() => setBreakdownView('today')}
              className={`min-h-[40px] rounded-[9px] text-[14px] font-semibold transition-colors ${
                breakdownView === 'today'
                  ? 'bg-white text-[var(--ink)] shadow-xs'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              If closed today
            </button>
          </div>
        )}

        {activeBreakdown && (
          <div className="divide-y divide-[var(--line)]">
            <Link
              href="/history?tab=savings"
              onClick={() => setBreakdownOpen(false)}
              className="flex min-h-[48px] items-center justify-between py-3"
            >
              <span className="body text-[var(--ink)]">Savings credited</span>
              <span className="body-strong tabular-nums text-[var(--ink)]">
                {formatUgx(activeBreakdown.savingsTotal)}
              </span>
            </Link>
            <Link
              href="/loans"
              onClick={() => setBreakdownOpen(false)}
              className="flex min-h-[48px] items-center justify-between py-3"
            >
              <span className="body text-[var(--ink)]">Loan principal owed</span>
              <span
                className="body-strong tabular-nums"
                style={{ color: activeBreakdown.principalOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
              >
                {activeBreakdown.principalOwed > 0
                  ? formatOwedUgx(activeBreakdown.principalOwed)
                  : 'UGX 0'}
              </span>
            </Link>
            <Link
              href="/loans"
              onClick={() => setBreakdownOpen(false)}
              className="flex min-h-[48px] items-center justify-between py-3"
            >
              <span className="body text-[var(--ink)]">Loan interest owed</span>
              <span
                className="body-strong tabular-nums"
                style={{ color: activeBreakdown.interestOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
              >
                {activeBreakdown.interestOwed > 0
                  ? formatOwedUgx(activeBreakdown.interestOwed)
                  : 'UGX 0'}
              </span>
            </Link>
            <Link
              href="/history?tab=fees"
              onClick={() => setBreakdownOpen(false)}
              className="flex min-h-[48px] items-center justify-between py-3"
            >
              <span className="body text-[var(--ink)]">Late fees owed</span>
              <span
                className="body-strong tabular-nums"
                style={{ color: activeBreakdown.feesOwed > 0 ? 'var(--danger)' : 'var(--ink)' }}
              >
                {activeBreakdown.feesOwed > 0 ? formatOwedUgx(activeBreakdown.feesOwed) : 'UGX 0'}
              </span>
            </Link>
            <div className="flex min-h-[48px] items-center justify-between py-3">
              <span className="body text-[var(--ink)]">Your share of loan interest and fees</span>
              <span className="body-strong tabular-nums text-[var(--green-700)]">
                {formatUgx(activeBreakdown.poolAShare)}
              </span>
            </div>
            <div className="flex min-h-[48px] items-center justify-between py-3">
              <span className="body text-[var(--ink)]">Your share of unit trust interest</span>
              <span className="body-strong tabular-nums text-[var(--green-700)]">
                {formatUgx(activeBreakdown.poolBShare)}
              </span>
            </div>
            <div className="flex min-h-[54px] items-center justify-between pt-4">
              <span className="heading text-[var(--ink)]">Payout</span>
              <span
                className="heading tabular-nums"
                style={{ color: activeBreakdown.payoutRounded < 0 ? 'var(--danger)' : 'var(--ink)' }}
              >
                {formatUgx(activeBreakdown.payoutRounded)}
              </span>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* Savings by Month Bottom Sheet */}
      <BottomSheet
        open={savingsSheetOpen}
        onClose={() => setSavingsSheetOpen(false)}
        title={`Savings in ${fiscalYear.year}`}
        subtitle={`Monthly commitment: ${formatUgx(session.monthlyCommitment)}`}
      >
        <div className="grid grid-cols-3 gap-2">
          {MONTH_SHORT_NAMES.map((name, idx) => {
            const month = idx + 1;
            const saved = closedToday?.savingsByMonth[month] ?? 0;
            const isPending = data.pendingSavingMonths.includes(month);
            const isDec = month > fiscalYear.settings.savingMonths;
            let status: string = 'Upcoming';
            if (saved >= session.monthlyCommitment) status = 'Verified';
            else if (saved > 0) status = 'Verified';
            else if (isPending) status = 'Pending';
            else if (!isDec && month < data.currentMonth) status = 'Missed';

            return (
              <div
                key={name}
                className="rounded-[12px] border border-[var(--line)] bg-[var(--cream)] p-2.5 text-center"
              >
                <div className="label text-[var(--ink)]">{name}</div>
                <div className="small mt-1 tabular-nums text-[var(--ink)]">
                  {saved > 0 ? formatUgxNumber(saved) : '—'}
                </div>
                <div className="mt-1.5 flex justify-center">
                  {status !== 'Upcoming' ? (
                    <StatusBadge status={status} />
                  ) : (
                    <span className="small text-[var(--ink-muted)]">{isDec ? 'Payout' : 'Due later'}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <Link
          href="/history?tab=savings"
          onClick={() => setSavingsSheetOpen(false)}
          className="btn-secondary mt-4 w-full"
        >
          Open full savings history
        </Link>
      </BottomSheet>

      {/* Profits & Shares Bottom Sheet */}
      <BottomSheet
        open={profitsSheetOpen}
        onClose={() => setProfitsSheetOpen(false)}
        title="Your share of profits"
        subtitle="Shared by how much you save from Jan to Nov"
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-[14px] bg-[var(--cream)] p-3.5">
            <div className="flex items-center gap-1">
              <span className="body-strong text-[var(--ink)]">Your shares so far</span>
              <InfoSheetButton
                title="Shares"
                body="Every UGX 100,000 you save between January and November earns 1 share. December savings are returned to you but do not earn shares."
              />
            </div>
            <span className="heading tabular-nums text-[var(--ink)]">
              {closedToday?.shareMonths ?? 0} ({(closedToday?.poolSharePct ?? 0).toFixed(1)}%)
            </span>
          </div>

          <div className="divide-y divide-[var(--line)] rounded-[14px] border border-[var(--line)] px-3.5">
            <div className="flex items-center justify-between py-3">
              <span className="body text-[var(--ink)]">Loan interest and fees</span>
              <span className="body-strong tabular-nums text-[var(--green-700)]">
                {formatUgx(closedToday?.poolAShare ?? 0)}
              </span>
            </div>
            <div className="flex items-center justify-between py-3">
              <span className="body text-[var(--ink)]">Unit trust interest</span>
              <span className="body-strong tabular-nums text-[var(--green-700)]">
                {formatUgx(closedToday?.poolBShare ?? 0)}
              </span>
            </div>
          </div>

          {!isClosed && projected && (
            <p className="small text-[var(--ink-muted)]">
              Projected full-year share of profits: <strong className="text-[var(--ink)]">{formatUgx(projected.totalProfitsShare)}</strong>.
            </p>
          )}
        </div>
      </BottomSheet>
    </AppShell>
  );
}
