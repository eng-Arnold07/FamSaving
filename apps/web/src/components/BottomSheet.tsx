'use client';

import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export function BottomSheet({ open, onClose, title, subtitle, children }: BottomSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        type="button"
        aria-label="Close sheet"
        onClick={onClose}
        className="fixed inset-0 bg-[#17231C]/45 transition-opacity"
      />
      <div className="relative z-10 flex max-h-[88vh] w-full max-w-[480px] flex-col rounded-t-[20px] bg-white sm:rounded-[20px]">
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[var(--line)] sm:hidden" />
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] px-4 py-3.5">
          <div>
            <h2 className="heading text-[var(--ink)]">{title}</h2>
            {subtitle && <p className="small mt-0.5 text-[var(--ink-muted)]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--cream)] hover:text-[var(--ink)]"
          >
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>
        <div className="overflow-y-auto px-4 py-4 pb-6">{children}</div>
      </div>
    </div>
  );
}
