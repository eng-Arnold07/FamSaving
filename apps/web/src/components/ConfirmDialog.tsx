'use client';

import React, { useEffect } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Confirmation modal used strictly for irreversible actions:
 * year-end close, ledger reversal, and recording a loan payout.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="fixed inset-0 bg-[#17231C]/50" onClick={() => !busy && onCancel()} />
      <div className="relative z-10 w-full max-w-[400px] rounded-[20px] border border-[var(--line)] bg-white p-5">
        <h2 className="heading text-[var(--ink)]">{title}</h2>
        <p className="body mt-2 text-[var(--ink-muted)]">{description}</p>
        <div className="mt-5 flex flex-col gap-2.5 sm:flex-row-reverse">
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={tone === 'danger' ? 'btn-danger w-full sm:w-auto' : 'btn-primary w-full sm:w-auto'}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="btn-secondary w-full sm:w-auto"
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
