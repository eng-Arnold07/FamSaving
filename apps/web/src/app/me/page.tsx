'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Bell,
  Download,
  FileText,
  Lock,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { formatShortDate, formatUgx } from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { ListSkeleton } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import { setStoredYear, useDashboard } from '@/lib/use-dashboard';

export default function MePage() {
  const router = useRouter();
  const { data, loading, reload } = useDashboard();
  const { showToast } = useToast();

  const [email, setEmail] = useState('');
  const [nokName, setNokName] = useState('');
  const [nokPhone, setNokPhone] = useState('');
  const [commitment, setCommitment] = useState(100_000);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    setEmail(data.session.email ?? '');
    setNokName(data.session.nextOfKinName ?? '');
    setNokPhone(data.session.nextOfKinPhone ?? '');
    setCommitment(data.session.monthlyCommitment);
  }, [data]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileErr(null);
    setSavingProfile(true);
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          nextOfKinName: nokName,
          nextOfKinPhone: nokPhone,
          ...(data && !data.commitmentLocked ? { monthlyCommitment: commitment } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setProfileErr(json.error ?? 'Could not save changes.');
        return;
      }
      showToast({ message: 'Profile saved.' });
      await reload();
    } finally {
      setSavingProfile(false);
    }
  };

  const handleMarkAllRead = async () => {
    await fetch('/api/notifications', { method: 'POST', body: JSON.stringify({}) });
    await reload();
  };

  const handleSignOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setStoredYear(null);
    router.replace('/login');
  };

  if (loading || !data) {
    return (
      <AppShell session={null}>
        <ListSkeleton rows={4} />
      </AppShell>
    );
  }

  const { session, fiscalYear, groupTotals, notifications, auditLog } = data;
  const unreadCount = notifications.filter((n) => !n.readAt).length;

  return (
    <AppShell session={session}>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="title text-[var(--ink)]">{session.fullName}</h1>
            <p className="small text-[var(--ink-muted)]">
              {session.phone} · {session.isTreasurer ? 'Treasurer' : 'Member'}
            </p>
          </div>
          <span
            className="flex h-12 w-12 items-center justify-center rounded-full text-[18px] font-bold"
            style={{ backgroundColor: 'var(--green-50)', color: 'var(--green-700)' }}
          >
            {session.fullName.slice(0, 1).toUpperCase()}
          </span>
        </div>

        {/* Year switcher & Year-end statement PDF */}
        <section className="fs-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="heading text-[var(--ink)]">Savings year &amp; statement</h2>
          </div>

          <div className="flex flex-wrap gap-2">
            {session.availableYears.map((y) => {
              const selected = y.year === fiscalYear.year;
              return (
                <button
                  key={y.id}
                  type="button"
                  onClick={() => {
                    setStoredYear(y.year);
                    reload();
                  }}
                  className="min-h-[44px] rounded-[12px] px-4 text-[15px] font-semibold transition-colors"
                  style={{
                    backgroundColor: selected ? 'var(--green-700)' : 'var(--cream)',
                    color: selected ? 'var(--cream)' : 'var(--ink)',
                  }}
                >
                  {y.year} {y.status === 'closed' ? '(Closed)' : '(Open)'}
                </button>
              );
            })}
          </div>

          <div className="flex gap-2.5 pt-1">
            <Link href="/statement" className="btn-secondary flex-1">
              <FileText className="h-4 w-4" strokeWidth={1.75} />
              View statement
            </Link>
            <a
              href={`/api/statements/${fiscalYear.year}/pdf`}
              className="btn-secondary flex-1"
            >
              <Download className="h-4 w-4" strokeWidth={1.75} />
              PDF
            </a>
          </div>
        </section>

        {/* Read-only Group Totals (plain language) */}
        <section className="fs-card p-4">
          <h2 className="heading text-[var(--ink)]">Our group in {fiscalYear.year}</h2>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div className="rounded-[12px] bg-[var(--cream)] p-3">
              <span className="label text-[var(--ink-muted)]">Total family savings</span>
              <p className="body-strong mt-0.5 tabular-nums text-[var(--ink)]">
                {formatUgx(groupTotals.totalSavings)}
              </p>
            </div>
            <div className="rounded-[12px] bg-[var(--cream)] p-3">
              <span className="label text-[var(--ink-muted)]">Profits to share</span>
              <p className="body-strong mt-0.5 tabular-nums text-[var(--green-700)]">
                {formatUgx(groupTotals.poolTotal)}
              </p>
            </div>
            <div className="rounded-[12px] bg-[var(--cream)] p-3">
              <span className="label text-[var(--ink-muted)]">Total shares</span>
              <p className="body-strong mt-0.5 tabular-nums text-[var(--ink)]">
                {groupTotals.totalShares}
              </p>
            </div>
            <div className="rounded-[12px] bg-[var(--cream)] p-3">
              <span className="label text-[var(--ink-muted)]">Active members</span>
              <p className="body-strong mt-0.5 tabular-nums text-[var(--ink)]">
                {groupTotals.activeMemberCount}
              </p>
            </div>
          </div>
        </section>

        {/* Profile details (optional email, next of kin, commitment) */}
        <form onSubmit={handleSaveProfile} className="fs-card p-4 space-y-4">
          <h2 className="heading text-[var(--ink)]">Your details</h2>

          <div>
            <label htmlFor="profile-commit" className="label block text-[var(--ink)]">
              Monthly saving ({fiscalYear.year})
            </label>
            {data.commitmentLocked ? (
              <div className="mt-1.5 flex items-center justify-between rounded-[12px] border border-[var(--line)] bg-[var(--cream)] px-3.5 py-3">
                <span className="body-strong tabular-nums text-[var(--ink)]">
                  {formatUgx(session.monthlyCommitment)}
                </span>
                <span className="small inline-flex items-center gap-1 text-[var(--ink-muted)]">
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Locked
                </span>
              </div>
            ) : (
              <select
                id="profile-commit"
                value={commitment}
                onChange={(e) => setCommitment(Number(e.target.value))}
                className="fs-input mt-1.5"
              >
                {[100_000, 200_000, 300_000, 400_000, 500_000].map((v) => (
                  <option key={v} value={v}>
                    {formatUgx(v)} a month
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label htmlFor="profile-email" className="label block text-[var(--ink)]">
              Email (optional)
            </label>
            <input
              id="profile-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Used for password resets"
              className="fs-input mt-1.5"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="profile-nok-name" className="label block text-[var(--ink)]">
                Next of kin name (optional)
              </label>
              <input
                id="profile-nok-name"
                type="text"
                value={nokName}
                onChange={(e) => setNokName(e.target.value)}
                className="fs-input mt-1.5"
              />
            </div>
            <div>
              <label htmlFor="profile-nok-phone" className="label block text-[var(--ink)]">
                Next of kin phone (optional)
              </label>
              <input
                id="profile-nok-phone"
                type="tel"
                value={nokPhone}
                onChange={(e) => setNokPhone(e.target.value)}
                placeholder="0772 123 456"
                className="fs-input mt-1.5"
              />
            </div>
          </div>
          <p className="small text-[var(--ink-muted)]">Next of kin is shown only to treasurers.</p>

          {profileErr && (
            <p role="alert" className="small flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{profileErr}</span>
            </p>
          )}

          <button type="submit" disabled={savingProfile} className="btn-primary w-full">
            {savingProfile ? 'Saving…' : 'Save details'}
          </button>
        </form>

        {/* Notifications */}
        <section className="fs-card p-4">
          <div className="flex items-center justify-between">
            <h2 className="heading inline-flex items-center gap-2 text-[var(--ink)]">
              <Bell className="h-5 w-5 text-[var(--green-700)]" strokeWidth={1.75} />
              Notifications
            </h2>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="min-h-[36px] text-[14px] font-semibold text-[var(--green-700)] hover:underline"
              >
                Mark all read
              </button>
            )}
          </div>
          <div className="mt-3 divide-y divide-[var(--line)]">
            {notifications.length === 0 ? (
              <p className="small py-2 text-[var(--ink-muted)]">No notifications yet.</p>
            ) : (
              notifications.slice(0, 8).map((n) => (
                <div key={n.id} className="py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="body-strong text-[var(--ink)]">{n.title}</p>
                    {!n.readAt && (
                      <span className="h-2.5 w-2.5 rounded-full bg-[var(--green-700)]" aria-label="Unread" />
                    )}
                  </div>
                  <p className="small mt-0.5 text-[var(--ink-muted)]">{n.body}</p>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Member's own audit trail */}
        {auditLog.length > 0 && (
          <section className="fs-card p-4">
            <h2 className="heading inline-flex items-center gap-2 text-[var(--ink)]">
              <ShieldCheck className="h-5 w-5 text-[var(--green-700)]" strokeWidth={1.75} />
              Record history
            </h2>
            <div className="mt-2 divide-y divide-[var(--line)]">
              {auditLog.slice(0, 6).map((a) => (
                <div key={a.id} className="flex items-center justify-between py-2.5">
                  <span className="small capitalize text-[var(--ink)]">
                    {a.action} {a.entity.replace(/_/g, ' ')}
                  </span>
                  <span className="small text-[var(--ink-muted)]">
                    {formatShortDate(a.at.slice(0, 10))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        <button type="button" onClick={handleSignOut} className="btn-secondary w-full">
          <LogOut className="h-4 w-4" strokeWidth={1.75} />
          Sign out
        </button>
      </div>
    </AppShell>
  );
}
