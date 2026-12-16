'use client';

import React from 'react';
import { AlertCircle, CheckCircle2, Clock } from 'lucide-react';

export type BadgeStatus =
  | 'Pending'
  | 'Late'
  | 'Waiting to send'
  | 'Verified'
  | 'Repaid'
  | 'Approved'
  | 'Active'
  | 'Closed'
  | 'Rejected'
  | 'Missed'
  | 'Owed'
  | 'Declined'
  | 'Withdrawn'
  | 'Left';

interface StatusBadgeProps {
  status: BadgeStatus | string;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const normalized = status.toLowerCase();

  if (
    normalized === 'verified' ||
    normalized === 'repaid' ||
    normalized === 'approved' ||
    normalized === 'active' ||
    normalized === 'closed' ||
    normalized === 'disbursed'
  ) {
    return (
      <span
        className="label inline-flex items-center gap-1 rounded-[6px] px-2 py-1"
        style={{ backgroundColor: 'var(--green-50)', color: 'var(--green-700)' }}
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }

  if (
    normalized === 'rejected' ||
    normalized === 'missed' ||
    normalized === 'owed' ||
    normalized === 'declined'
  ) {
    return (
      <span
        className="label inline-flex items-center gap-1 rounded-[6px] border px-2 py-1"
        style={{
          backgroundColor: 'var(--white)',
          color: 'var(--danger)',
          borderColor: 'rgba(180, 35, 24, 0.35)',
        }}
      >
        <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }

  // Pending, Late, Waiting to send, Closing, Withdrawn
  return (
    <span
      className="label inline-flex items-center gap-1 rounded-[6px] px-2 py-1"
      style={{ backgroundColor: 'var(--gold-50)', color: 'var(--gold-ink)' }}
    >
      <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}
