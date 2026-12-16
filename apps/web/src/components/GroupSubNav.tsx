'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { AuthSession } from '@/lib/auth';
import { setStoredYear } from '@/lib/use-dashboard';

interface GroupSubNavProps {
  session: AuthSession;
  pendingCount: number;
  pendingLoansCount?: number;
  pendingJoinsCount?: number;
  onYearChange?: () => void;
}

export function GroupSubNav({
  session,
  pendingCount,
  pendingLoansCount = 0,
  pendingJoinsCount = 0,
  onYearChange,
}: GroupSubNavProps) {
  const pathname = usePathname();

  const items = [
    { href: '/group', label: 'Overview', exact: true, badge: 0 },
    { href: '/group/verify', label: 'Verify', exact: false, badge: pendingCount },
    { href: '/group/loans', label: 'Loans', exact: false, badge: pendingLoansCount },
    { href: '/group/fund', label: 'Unit trust', exact: false, badge: 0 },
    { href: '/group/members', label: 'Members', exact: false, badge: pendingJoinsCount },
    { href: '/group/settings', label: 'Close & settings', exact: false, badge: 0 },
  ];

  return (
    <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1">
        {items.map((item) => {
          const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold transition-colors"
              style={{
                backgroundColor: active ? 'var(--green-700)' : 'var(--white)',
                color: active ? 'var(--cream)' : 'var(--ink)',
                border: active ? '1px solid var(--green-700)' : '1px solid var(--line)',
              }}
            >
              <span>{item.label}</span>
              {item.badge > 0 && (
                <span
                  className="rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none"
                  style={{
                    backgroundColor: active ? 'var(--gold-400)' : 'var(--green-50)',
                    color: active ? 'var(--ink)' : 'var(--green-700)',
                  }}
                >
                  {item.badge}
                </span>
              )}
            </Link>
          );
        })}
      </div>

      {/* Quick year switcher for treasurer */}
      <div className="flex shrink-0 items-center gap-1.5">
        {session.availableYears.map((y) => {
          const selected = y.year === session.fiscalYear;
          return (
            <button
              key={y.id}
              type="button"
              onClick={() => {
                setStoredYear(y.year);
                onYearChange?.();
              }}
              className="min-h-[36px] rounded-[10px] px-3 text-[13px] font-semibold"
              style={{
                backgroundColor: selected ? 'var(--ink)' : 'var(--white)',
                color: selected ? 'var(--cream)' : 'var(--ink-muted)',
                border: '1px solid var(--line)',
              }}
            >
              {y.year}
            </button>
          );
        })}
      </div>
    </div>
  );
}
