'use client';

import React, { useEffect } from 'react';
import { dataUrlToFile, listOfflineDeposits, removeOfflineDeposit } from '@/lib/offline';
import { useToast } from './Toast';

export function OfflineSyncManager() {
  const { showToast } = useToast();

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }

    const syncQueue = async () => {
      if (!navigator.onLine) return;
      try {
        const queued = await listOfflineDeposits();
        if (queued.length === 0) return;

        let syncedCount = 0;
        for (const item of queued) {
          const form = new FormData();
          form.append('totalAmount', String(item.totalAmount));
          form.append('paidOn', item.paidOn);
          form.append('lines', JSON.stringify(item.lines));
          form.append('receipt', dataUrlToFile(item.receiptDataUrl, item.receiptName, item.receiptType));
          form.append('forceDuplicate', 'true');

          const res = await fetch('/api/deposits', { method: 'POST', body: form });
          if (res.ok) {
            await removeOfflineDeposit(item.id);
            syncedCount++;
          }
        }
        if (syncedCount > 0) {
          showToast({
            message:
              syncedCount === 1
                ? 'Your saved deposit was sent for checking.'
                : `${syncedCount} saved deposits were sent for checking.`,
          });
          window.dispatchEvent(new CustomEvent('famsaving:synced'));
        }
      } catch {
        // Retry next time online
      }
    };

    syncQueue();
    window.addEventListener('online', syncQueue);
    return () => window.removeEventListener('online', syncQueue);
  }, [showToast]);

  return null;
}
