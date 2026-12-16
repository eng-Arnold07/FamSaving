'use client';

import React, { createContext, useCallback, useContext, useState } from 'react';
import { X } from 'lucide-react';

export interface ToastItem {
  id: string;
  message: string;
  tone?: 'default' | 'success' | 'danger';
  undoLabel?: string;
  onUndo?: () => void | Promise<void>;
}

interface ToastContextValue {
  showToast: (item: Omit<ToastItem, 'id'>) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (item: Omit<ToastItem, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-2), { ...item, id }]);
      const duration = item.onUndo ? 6000 : 4000;
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, duration);
    },
    [],
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex w-full max-w-[448px] items-center justify-between gap-3 rounded-[12px] px-4 py-3 text-[15px] leading-5 shadow-md"
            style={{
              backgroundColor: t.tone === 'danger' ? 'var(--danger)' : 'var(--ink)',
              color: 'var(--cream)',
            }}
          >
            <span className="flex-1 font-medium">{t.message}</span>
            {t.onUndo && (
              <button
                type="button"
                onClick={async () => {
                  dismiss(t.id);
                  await t.onUndo?.();
                }}
                className="min-h-[36px] shrink-0 rounded-[8px] px-3 py-1 font-semibold underline-offset-2 hover:underline"
                style={{ color: 'var(--gold-400)' }}
              >
                {t.undoLabel ?? 'Undo'}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full opacity-80 hover:opacity-100"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
