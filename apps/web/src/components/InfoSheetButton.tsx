'use client';

import React, { useState } from 'react';
import { Info } from 'lucide-react';
import { BottomSheet } from './BottomSheet';

interface InfoSheetButtonProps {
  title: string;
  body: string;
  ariaLabel?: string;
  onGold?: boolean;
}

/**
 * Small (i) button that opens a <=40 word explanation sheet.
 */
export function InfoSheetButton({ title, body, ariaLabel, onGold = false }: InfoSheetButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        aria-label={ariaLabel ?? `Explain ${title}`}
        className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
          onGold
            ? 'text-[var(--ink)]/75 hover:bg-[#17231C]/10 hover:text-[var(--ink)]'
            : 'text-[var(--ink-muted)] hover:bg-[var(--cream)] hover:text-[var(--ink)]'
        }`}
      >
        <Info className="h-4 w-4" strokeWidth={1.75} />
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title={title}>
        <p className="body text-[var(--ink)]">{body}</p>
      </BottomSheet>
    </>
  );
}
