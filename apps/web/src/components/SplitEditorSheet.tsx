'use client';

import React, { useEffect, useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import {
  MONTH_NAMES,
  formatUgxNumber,
  validateAllocationLines,
  type AllocationLine,
  type DepositLineType,
} from '@famsaving/engine';
import { BottomSheet } from './BottomSheet';

interface SplitEditorSheetProps {
  open: boolean;
  onClose: () => void;
  totalAmount: number;
  initialLines: AllocationLine[];
  defaultMembershipId: string;
  members: Array<{ membershipId: string; fullName: string }>;
  loans: Array<{ id: string; label: string }>;
  onSave: (lines: AllocationLine[]) => void;
  saveLabel?: string;
}

export function SplitEditorSheet({
  open,
  onClose,
  totalAmount,
  initialLines,
  defaultMembershipId,
  members,
  loans,
  onSave,
  saveLabel = 'Use this split',
}: SplitEditorSheetProps) {
  const [lines, setLines] = useState<AllocationLine[]>(initialLines);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLines(
        initialLines.length > 0
          ? initialLines.map((l) => ({ ...l }))
          : [
              {
                beneficiaryMembershipId: defaultMembershipId,
                type: 'saving',
                amount: totalAmount,
                forMonth: 1,
                loanId: null,
                note: null,
              },
            ],
      );
      setError(null);
    }
  }, [open, initialLines, defaultMembershipId, totalAmount]);

  const currentSum = lines.reduce((s, l) => s + (Number.isFinite(l.amount) ? l.amount : 0), 0);
  const remaining = totalAmount - currentSum;

  const updateLine = (idx: number, patch: Partial<AllocationLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
    setError(null);
  };

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      {
        beneficiaryMembershipId: defaultMembershipId,
        type: 'late_fee',
        amount: Math.max(0, remaining),
        forMonth: 1,
        loanId: null,
        note: null,
      },
    ]);
  };

  const removeLine = (idx: number) => {
    setLines((prev) => prev.filter((_, i) => i !== idx));
    setError(null);
  };

  const handleConfirm = () => {
    const check = validateAllocationLines(totalAmount, lines);
    if (!check.valid) {
      setError(check.error);
      return;
    }
    onSave(lines);
    onClose();
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Where the money goes"
      subtitle={`Lines must add to UGX ${formatUgxNumber(totalAmount)}`}
    >
      <div className="space-y-3">
        {lines.map((line, idx) => (
          <div key={idx} className="rounded-[14px] border border-[var(--line)] bg-[var(--cream)] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <select
                aria-label={`Line ${idx + 1} type`}
                value={line.type}
                onChange={(e) => {
                  const type = e.target.value as DepositLineType;
                  updateLine(idx, {
                    type,
                    forMonth: type === 'saving' || type === 'late_fee' ? line.forMonth ?? 1 : null,
                    loanId: type === 'loan_repayment' ? loans[0]?.id ?? null : null,
                    note: type === 'other' ? line.note ?? '' : null,
                  });
                }}
                className="fs-input min-h-[44px] flex-1 bg-white py-2"
              >
                <option value="saving">Monthly saving</option>
                <option value="late_fee">Late fee</option>
                {loans.length > 0 && <option value="loan_repayment">Loan repayment</option>}
                <option value="other">Other</option>
              </select>
              {lines.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeLine(idx)}
                  aria-label="Remove line"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[var(--line)] bg-white text-[var(--danger)]"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(line.type === 'saving' || line.type === 'late_fee') && (
                <div>
                  <label className="label block text-[var(--ink-muted)]">Month</label>
                  <select
                    value={line.forMonth ?? 1}
                    onChange={(e) => updateLine(idx, { forMonth: Number(e.target.value) })}
                    className="fs-input mt-1 min-h-[44px] bg-white py-2"
                  >
                    {MONTH_NAMES.map((mName, mIdx) => (
                      <option key={mName} value={mIdx + 1}>
                        {mName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {line.type === 'loan_repayment' && (
                <div>
                  <label className="label block text-[var(--ink-muted)]">Loan</label>
                  <select
                    value={line.loanId ?? ''}
                    onChange={(e) => updateLine(idx, { loanId: e.target.value || null })}
                    className="fs-input mt-1 min-h-[44px] bg-white py-2"
                  >
                    {loans.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {line.type === 'other' && (
                <div>
                  <label className="label block text-[var(--ink-muted)]">Note</label>
                  <input
                    type="text"
                    value={line.note ?? ''}
                    onChange={(e) => updateLine(idx, { note: e.target.value })}
                    placeholder="What is this for?"
                    className="fs-input mt-1 min-h-[44px] bg-white py-2"
                  />
                </div>
              )}

              <div>
                <label className="label block text-[var(--ink-muted)]">Amount (UGX)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={line.amount > 0 ? formatUgxNumber(line.amount) : ''}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '');
                    updateLine(idx, { amount: digits ? Number(digits) : 0 });
                  }}
                  className="fs-input mt-1 min-h-[44px] bg-white py-2 text-right tabular-nums"
                />
              </div>
            </div>

            {members.length > 1 && (
              <div>
                <label className="label block text-[var(--ink-muted)]">Member</label>
                <select
                  value={line.beneficiaryMembershipId}
                  onChange={(e) => updateLine(idx, { beneficiaryMembershipId: e.target.value })}
                  className="fs-input mt-1 min-h-[44px] bg-white py-2"
                >
                  {members.map((m) => (
                    <option key={m.membershipId} value={m.membershipId}>
                      {m.fullName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        ))}

        <button
          type="button"
          onClick={addLine}
          className="btn-secondary w-full"
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} />
          Add another line
        </button>

        <div className="flex items-center justify-between rounded-[12px] border border-[var(--line)] bg-white px-3.5 py-2.5">
          <span className="small text-[var(--ink-muted)]">Lines total</span>
          <span
            className="body-strong tabular-nums"
            style={{ color: remaining === 0 ? 'var(--green-700)' : 'var(--danger)' }}
          >
            UGX {formatUgxNumber(currentSum)} / {formatUgxNumber(totalAmount)}
          </span>
        </div>

        {error && (
          <p role="alert" className="small flex items-center gap-1.5 text-[var(--danger)]">
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{error}</span>
          </p>
        )}

        <button type="button" onClick={handleConfirm} className="btn-primary w-full">
          {saveLabel}
        </button>
      </div>
    </BottomSheet>
  );
}
