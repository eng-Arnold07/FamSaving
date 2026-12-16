'use client';

import React, { useState } from 'react';
import { ExternalLink, FileText, ZoomIn } from 'lucide-react';
import { BottomSheet } from './BottomSheet';

interface ReceiptViewerProps {
  url: string;
  alt?: string;
  compact?: boolean;
}

export function ReceiptViewer({ url, alt = 'Payment receipt', compact = false }: ReceiptViewerProps) {
  const [zoomOpen, setZoomOpen] = useState(false);
  const isPdf = url.toLowerCase().includes('.pdf');

  if (isPdf) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-between rounded-[12px] border border-[var(--line)] bg-[var(--cream)] px-3.5 py-3 text-[var(--green-700)]"
      >
        <span className="flex items-center gap-2 font-semibold">
          <FileText className="h-5 w-5" strokeWidth={1.75} />
          Open PDF receipt
        </span>
        <ExternalLink className="h-4 w-4" strokeWidth={1.75} />
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomOpen(true)}
        className="group relative block w-full overflow-hidden rounded-[12px] border border-[var(--line)] bg-[var(--cream)] text-left"
        aria-label="Enlarge receipt photo"
      >
        <img
          src={url}
          alt={alt}
          className={`w-full object-contain ${compact ? 'max-h-48' : 'max-h-72'}`}
        />
        <span className="label absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-[8px] bg-[#17231C]/80 px-2.5 py-1 text-[var(--cream)]">
          <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.75} />
          View full
        </span>
      </button>

      <BottomSheet open={zoomOpen} onClose={() => setZoomOpen(false)} title="Receipt photo">
        <img src={url} alt={alt} className="w-full rounded-[12px] border border-[var(--line)]" />
      </BottomSheet>
    </>
  );
}
