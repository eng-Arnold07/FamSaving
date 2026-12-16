'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Clock3,
  HandCoins,
  Home,
  User,
  Users,
  WifiOff,
} from 'lucide-react';
import type { AuthSession } from '@/lib/auth';

interface AppShellProps {
  session: AuthSession | null;
  wide?: boolean;
  hideNav?: boolean;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}

export function AppShell({
  session,
  wide = false,
  hideNav = false,
  headerRight,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const navItems = [
    { href: '/', label: 'Home', icon: Home, active: pathname === '/' },
    { href: '/history', label: 'History', icon: Clock3, active: pathname.startsWith('/history') },
    { href: '/loans', label: 'Loans', icon: HandCoins, active: pathname.startsWith('/loans') },
    { href: '/me', label: 'Me', icon: User, active: pathname.startsWith('/me') || pathname.startsWith('/statement') },
    ...(session?.isTreasurer
      ? [
          {
            href: '/group',
            label: 'Group',
            icon: Users,
            active: pathname.startsWith('/group'),
            badge: session.pendingDepositsCount,
          },
        ]
      : []),
  ];

  const containerClass = wide
    ? 'mx-auto w-full max-w-7xl px-4 md:px-6'
    : 'mx-auto w-full max-w-[480px] px-4';

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--cream)]">
      {/* Top header with official horizontal FamSaving logo & generous clear space */}
      <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--cream)]/95 backdrop-blur-sm">
        <div className={`${containerClass} flex h-14 items-center justify-between gap-3`}>
          <Link href="/" className="inline-flex items-center py-1" aria-label="FamSaving Home">
            <img
              src="/brand/famsaving-logo-horizontal.svg"
              alt="FamSaving"
              className="h-7 w-auto"
              width={132}
              height={28}
            />
          </Link>
          <div className="flex items-center gap-2">
            {session && session.fiscalYearStatus === 'closed' && (
              <span
                className="label rounded-[6px] px-2 py-1"
                style={{ backgroundColor: 'var(--green-50)', color: 'var(--green-700)' }}
              >
                {session.fiscalYear} Closed
              </span>
            )}
            {headerRight}
          </div>
        </div>
        {offline && (
          <div
            className="flex items-center justify-center gap-2 px-4 py-1.5 text-[13px] font-semibold"
            style={{ backgroundColor: 'var(--gold-50)', color: 'var(--gold-ink)' }}
            role="status"
          >
            <WifiOff className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>You are offline. Deposits will save and send when back online.</span>
          </div>
        )}
      </header>

      <main className={`${containerClass} flex-1 py-4 ${hideNav ? 'pb-8' : 'pb-24'}`}>
        {children}
      </main>

      {/* Bottom tab bar: 4 items for members, 5 with badge for treasurers */}
      {!hideNav && session && (
        <nav
          aria-label="Main navigation"
          className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-[var(--line)] bg-white"
        >
          <div className="mx-auto flex max-w-[480px] items-stretch justify-around">
            {navItems.map((item) => {
              const Icon = item.icon;
              const badge = 'badge' in item ? item.badge : 0;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={item.active ? 'page' : undefined}
                  className="relative flex min-h-[58px] flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 transition-colors"
                  style={{
                    color: item.active ? 'var(--green-700)' : 'var(--ink-muted)',
                  }}
                >
                  <span className="relative inline-flex items-center justify-center">
                    <Icon className="h-5 w-5" strokeWidth={item.active ? 2.1 : 1.75} aria-hidden="true" />
                    {typeof badge === 'number' && badge > 0 && (
                      <span
                        className="absolute -right-2.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none"
                        style={{ backgroundColor: 'var(--green-700)', color: 'var(--cream)' }}
                        aria-label={`${badge} deposits waiting`}
                      >
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </span>
                  <span className={`text-[12px] leading-4 ${item.active ? 'font-bold' : 'font-medium'}`}>
                    {item.label}
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
