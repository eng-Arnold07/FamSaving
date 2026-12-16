'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  ImagePlus,
  Users,
} from 'lucide-react';
import {
  formatDayMonth,
  formatShortDate,
  formatUgx,
  formatUgxNumber,
  getMonthDeadlineDate,
  getMonthName,
  suggestDepositAllocation,
  validateAllocationLines,
  type AllocationLine,
} from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { BottomSheet } from '@/components/BottomSheet';
import { HomeSkeleton } from '@/components/Skeleton';
import { SplitEditorSheet } from '@/components/SplitEditorSheet';
import { useToast } from '@/components/Toast';
import { processReceiptOnDevice } from '@/lib/image';
import {
  clearDepositDraft,
  dataUrlToFile,
  enqueueOfflineDeposit,
  fileToDataUrl,
  loadDepositDraft,
  saveDepositDraft,
} from '@/lib/offline';
import { useDashboard } from '@/lib/use-dashboard';

function AddDepositInner() {
  const router = useRouter();
  const params = useSearchParams();
  const fixDepositId = params.get('fix');
  const { data, loading } = useDashboard();
  const { showToast } = useToast();

  const [initialized, setInitialized] = useState(false);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [existingReceiptPath, setExistingReceiptPath] = useState<string | null>(null);
  const [qualityWarning, setQualityWarning] = useState<string | null>(null);

  const [amountInput, setAmountInput] = useState('');
  const [amountTouchedByUser, setAmountTouchedByUser] = useState(false);
  const [paidOn, setPaidOn] = useState('');
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [forSomeoneElse, setForSomeoneElse] = useState(false);
  const [beneficiaryMembershipId, setBeneficiaryMembershipId] = useState('');
  const [customLines, setCustomLines] = useState<AllocationLine[] | null>(null);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);

  const [errors, setErrors] = useState<{ receipt?: string; amount?: string; lines?: string; form?: string }>({});
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  const fixDeposit = useMemo(
    () => (fixDepositId && data ? data.deposits.find((d) => d.id === fixDepositId) ?? null : null),
    [fixDepositId, data],
  );

  // Initialize from fixDeposit OR saved IndexedDB draft OR smart defaults
  useEffect(() => {
    if (!data || initialized) return;
    const init = async () => {
      if (fixDeposit) {
        setAmountInput(formatUgxNumber(fixDeposit.totalAmount));
        setAmountTouchedByUser(true);
        setPaidOn(fixDeposit.paidOn);
        setExistingReceiptPath(fixDeposit.receiptPath);
        setReceiptPreview(fixDeposit.receiptUrl);
        const firstBen = fixDeposit.lines[0]?.beneficiaryMembershipId ?? data.session.membershipId ?? '';
        setBeneficiaryMembershipId(firstBen);
        setForSomeoneElse(firstBen !== data.session.membershipId);
        setCustomLines(
          fixDeposit.lines.map((l) => ({
            beneficiaryMembershipId: l.beneficiaryMembershipId,
            type: l.type,
            amount: l.amount,
            forMonth: l.forMonth,
            loanId: l.loanId,
            note: l.note,
          })),
        );
        setInitialized(true);
        return;
      }

      const draft = await loadDepositDraft().catch(() => null);
      if (draft && (draft.totalAmountText || draft.receiptDataUrl)) {
        setAmountInput(draft.totalAmountText);
        setAmountTouchedByUser(Boolean(draft.totalAmountText));
        setPaidOn(draft.paidOn || data.todayIso);
        const ben = draft.beneficiaryMembershipId || data.session.membershipId || '';
        setBeneficiaryMembershipId(ben);
        setForSomeoneElse(ben !== data.session.membershipId);
        setCustomLines(draft.customLines);
        if (draft.receiptDataUrl && draft.receiptName) {
          setReceiptPreview(draft.receiptDataUrl);
          setReceiptFile(
            dataUrlToFile(draft.receiptDataUrl, draft.receiptName, draft.receiptType || 'image/jpeg'),
          );
        }
        setInitialized(true);
        return;
      }

      const defaultAmt = data.suggestedDeposit?.suggestedTotal ?? data.session.monthlyCommitment;
      setAmountInput(formatUgxNumber(defaultAmt));
      setPaidOn(data.todayIso);
      setBeneficiaryMembershipId(data.session.membershipId ?? '');
      setInitialized(true);
    };
    init();
  }, [data, fixDeposit, initialized]);

  const numericAmount = useMemo(() => {
    const digits = amountInput.replace(/\D/g, '');
    return digits ? Number(digits) : 0;
  }, [amountInput]);

  // Compute live automatic allocation whenever date/amount/beneficiary changes
  const autoAllocation = useMemo(() => {
    if (!data || !beneficiaryMembershipId || !paidOn) return null;
    const isSelf = beneficiaryMembershipId === data.session.membershipId;
    return suggestDepositAllocation({
      membershipId: beneficiaryMembershipId,
      monthlyCommitment: data.session.monthlyCommitment,
      savingsByMonth: isSelf ? data.closedToday?.savingsByMonth ?? {} : {},
      unpaidFeesByMonth: isSelf ? data.unpaidFeesByMonth : {},
      activeLoans: isSelf
        ? data.loans
            .filter((l) => l.status === 'active' && l.schedule.totalOwed > 0)
            .map((l) => ({
              loanId: l.id,
              totalOwed: l.schedule.totalOwed,
              interestOwed: l.schedule.interestOwed,
              principalOwed: l.schedule.principalOwed,
            }))
        : [],
      paidOnDate: paidOn,
      currentMonth: data.currentMonth,
      settings: data.fiscalYear.settings,
      totalAmountOverride: amountTouchedByUser ? numericAmount : undefined,
    });
  }, [data, beneficiaryMembershipId, paidOn, amountTouchedByUser, numericAmount]);

  // Keep prefilled amount synced when user changes Date Paid before manually overriding amount
  useEffect(() => {
    if (!initialized || amountTouchedByUser || !autoAllocation) return;
    setAmountInput(formatUgxNumber(autoAllocation.suggestedTotal));
  }, [initialized, amountTouchedByUser, autoAllocation]);

  const activeLines: AllocationLine[] = useMemo(() => {
    if (customLines && customLines.length > 0) return customLines;
    return autoAllocation?.lines ?? [];
  }, [customLines, autoAllocation]);

  // Auto-save draft on every change (UX §2: Nothing is lost)
  useEffect(() => {
    if (!initialized || fixDepositId) return;
    const persist = async () => {
      let receiptDataUrl: string | null = null;
      if (receiptFile) {
        receiptDataUrl = await fileToDataUrl(receiptFile).catch(() => null);
      }
      await saveDepositDraft({
        totalAmountText: amountInput,
        paidOn,
        beneficiaryMembershipId,
        customLines,
        receiptDataUrl,
        receiptName: receiptFile?.name ?? null,
        receiptType: receiptFile?.type ?? null,
      }).catch(() => undefined);
    };
    const timer = setTimeout(persist, 250);
    return () => clearTimeout(timer);
  }, [initialized, fixDepositId, amountInput, paidOn, beneficiaryMembershipId, customLines, receiptFile]);

  const handleReceiptSelected = async (file: File | undefined) => {
    if (!file) return;
    setErrors((p) => ({ ...p, receipt: undefined }));
    setDuplicateWarning(null);
    try {
      const processed = await processReceiptOnDevice(file);
      setReceiptFile(processed.file);
      setReceiptPreview(processed.previewUrl);
      setQualityWarning(processed.qualityWarning);
    } catch (err) {
      setErrors((p) => ({
        ...p,
        receipt: err instanceof Error ? err.message : 'Could not read that photo.',
      }));
    }
  };

  const formatLineLabel = (line: AllocationLine) => {
    const memberName =
      data?.memberPicker.find((m) => m.membershipId === line.beneficiaryMembershipId)?.fullName ?? '';
    const suffix =
      line.beneficiaryMembershipId !== data?.session.membershipId && memberName
        ? ` · for ${memberName}`
        : '';

    if (line.type === 'saving') {
      return `For ${line.forMonth ? getMonthName(line.forMonth) : 'saving'}${suffix}`;
    }
    if (line.type === 'late_fee') {
      const deadlineText =
        line.forMonth && data
          ? ` · paid after ${formatDayMonth(
              getMonthDeadlineDate(data.fiscalYear.year, line.forMonth, data.fiscalYear.settings.deadlineDay),
            )}`
          : '';
      return `Late fee${deadlineText}${suffix}`;
    }
    if (line.type === 'loan_repayment') {
      return `Loan repayment${suffix}`;
    }
    return `${line.note || 'Other'}${suffix}`;
  };

  const livePreviewText = useMemo(() => {
    if (!activeLines.length || numericAmount <= 0) return null;
    const savingLines = activeLines.filter((l) => l.type === 'saving');
    const feeLines = activeLines.filter((l) => l.type === 'late_fee');
    const loanLines = activeLines.filter((l) => l.type === 'loan_repayment');

    const parts: string[] = [];
    if (savingLines.length === 1 && savingLines[0].forMonth) {
      parts.push(getMonthName(savingLines[0].forMonth));
    } else if (savingLines.length > 1) {
      parts.push(`${savingLines.length} months`);
    }
    if (feeLines.length > 0) parts.push('late fee');
    if (loanLines.length > 0) parts.push('loan repayment');

    const selfSaving = savingLines
      .filter((l) => l.beneficiaryMembershipId === data?.session.membershipId)
      .reduce((s, l) => s + l.amount, 0);

    const coverStr = parts.length > 0 ? `Covers ${parts.join(' + ')}` : '';
    const riseStr =
      selfSaving > 0 ? ` · Your payout rises by about ${formatUgxNumber(selfSaving)}` : '';
    return `${coverStr}${riseStr}`;
  }, [activeLines, numericAmount, data?.session.membershipId]);

  const submitDeposit = async (forceDuplicate = false) => {
    if (!data) return;
    const nextErrors: typeof errors = {};

    if (!receiptFile && !existingReceiptPath) {
      nextErrors.receipt = 'Add a photo of your receipt.';
    }
    if (numericAmount <= 0) {
      nextErrors.amount = 'Enter the amount on the receipt.';
    }
    const splitCheck = validateAllocationLines(numericAmount, activeLines);
    if (!splitCheck.valid && numericAmount > 0) {
      nextErrors.lines = splitCheck.error ?? 'Check where the money goes.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.receipt) cameraRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else if (nextErrors.amount) amountRef.current?.focus();
      return;
    }

    setErrors({});
    setSubmitting(true);

    // Offline queuing support (UX §6 & §11)
    if (typeof navigator !== 'undefined' && !navigator.onLine && receiptFile && !fixDepositId) {
      const receiptDataUrl = await fileToDataUrl(receiptFile);
      const benName =
        data.memberPicker.find((m) => m.membershipId === beneficiaryMembershipId)?.fullName ??
        data.session.fullName;
      await enqueueOfflineDeposit({
        id: `offline-${Date.now()}`,
        totalAmount: numericAmount,
        paidOn,
        lines: activeLines,
        receiptDataUrl,
        receiptName: receiptFile.name,
        receiptType: receiptFile.type || 'image/jpeg',
        createdAt: new Date().toISOString(),
        beneficiaryName: benName,
      });
      await clearDepositDraft();
      setSubmitting(false);
      showToast({
        message: "Couldn't send. Your deposit is saved and will send when you're back online.",
      });
      router.replace('/history');
      return;
    }

    try {
      const form = new FormData();
      form.append('totalAmount', String(numericAmount));
      form.append('paidOn', paidOn);
      form.append('lines', JSON.stringify(activeLines));
      if (receiptFile) {
        form.append('receipt', receiptFile);
      } else if (existingReceiptPath) {
        form.append('existingReceiptPath', existingReceiptPath);
      }
      if (forceDuplicate) {
        form.append('forceDuplicate', 'true');
      }

      const url = fixDepositId ? `/api/deposits/${fixDepositId}` : '/api/deposits';
      const method = fixDepositId ? 'PATCH' : 'POST';
      const res = await fetch(url, { method, body: form });
      const resData = await res.json().catch(() => ({}));

      if (res.status === 409 && resData.warning) {
        setDuplicateWarning(resData.error);
        setSubmitting(false);
        return;
      }

      if (!res.ok) {
        if (resData.field === 'receipt') setErrors({ receipt: resData.error });
        else if (resData.field === 'amount') setErrors({ amount: resData.error });
        else if (resData.field === 'lines') setErrors({ lines: resData.error });
        else setErrors({ form: resData.error ?? 'Could not save deposit.' });
        setSubmitting(false);
        return;
      }

      await clearDepositDraft();
      const createdId = resData.id as string | undefined;
      showToast({
        message: fixDepositId ? 'Updated and sent for checking.' : 'Sent for checking.',
        ...(createdId && !fixDepositId
          ? {
              undoLabel: 'Undo',
              onUndo: async () => {
                await fetch(`/api/deposits/${createdId}/withdraw`, { method: 'POST' });
                window.dispatchEvent(new CustomEvent('famsaving:synced'));
              },
            }
          : {}),
      });
      router.replace('/history');
      router.refresh();
    } catch {
      // Network dropped mid-request -> queue offline so nothing is lost
      if (receiptFile && !fixDepositId) {
        const receiptDataUrl = await fileToDataUrl(receiptFile);
        const benName =
          data.memberPicker.find((m) => m.membershipId === beneficiaryMembershipId)?.fullName ??
          data.session.fullName;
        await enqueueOfflineDeposit({
          id: `offline-${Date.now()}`,
          totalAmount: numericAmount,
          paidOn,
          lines: activeLines,
          receiptDataUrl,
          receiptName: receiptFile.name,
          receiptType: receiptFile.type || 'image/jpeg',
          createdAt: new Date().toISOString(),
          beneficiaryName: benName,
        });
        await clearDepositDraft();
        showToast({
          message: "Couldn't send. Your deposit is saved and will send when you're back online.",
        });
        router.replace('/history');
      } else {
        setErrors({ form: "Couldn't send. Check your connection and try again." });
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !data) {
    return (
      <AppShell session={null} hideNav>
        <HomeSkeleton />
      </AppShell>
    );
  }

  const primaryDueMonth = autoAllocation?.primarySavingMonth;
  const dueHelper =
    primaryDueMonth && primaryDueMonth <= data.fiscalYear.settings.savingMonths
      ? `Due by ${formatShortDate(
          getMonthDeadlineDate(data.fiscalYear.year, primaryDueMonth, data.fiscalYear.settings.deadlineDay),
        )}`
      : null;

  const problemList = [
    errors.receipt ? { key: 'receipt', text: errors.receipt } : null,
    errors.amount ? { key: 'amount', text: errors.amount } : null,
    errors.lines ? { key: 'lines', text: errors.lines } : null,
  ].filter(Boolean) as Array<{ key: string; text: string }>;

  return (
    <AppShell session={data.session} hideNav>
      <div className="space-y-5 pb-24">
        <div className="flex items-center gap-2">
          <Link
            href="/"
            aria-label="Back to Home"
            className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink)] hover:bg-white"
          >
            <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
          </Link>
          <h1 className="title text-[var(--ink)]">
            {fixDepositId ? 'Fix deposit' : 'Add deposit'}
          </h1>
        </div>

        {fixDeposit?.rejectReason && (
          <div
            className="rounded-[14px] border bg-white px-4 py-3"
            style={{ borderColor: 'rgba(180,35,24,0.35)' }}
          >
            <p className="label text-[var(--danger)]">Treasurer note</p>
            <p className="body mt-0.5 text-[var(--ink)]">{fixDeposit.rejectReason}</p>
          </div>
        )}

        {problemList.length > 1 && (
          <div
            role="alert"
            className="rounded-[14px] border bg-white px-4 py-3"
            style={{ borderColor: 'rgba(180,35,24,0.35)', color: 'var(--danger)' }}
          >
            <p className="body-strong">{problemList.length} things to fix</p>
            <ul className="small mt-1 space-y-1">
              {problemList.map((p) => (
                <li key={p.key}>• {p.text}</li>
              ))}
            </ul>
          </div>
        )}

        {/* 1. Receipt photo: large camera tile + Choose from gallery */}
        <div>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            aria-label="Take photo of receipt"
            onChange={(e) => handleReceiptSelected(e.target.files?.[0])}
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            aria-label="Choose receipt from gallery"
            onChange={(e) => handleReceiptSelected(e.target.files?.[0])}
          />

          {receiptPreview ? (
            <div className="fs-card overflow-hidden p-3">
              <div className="relative overflow-hidden rounded-[12px] bg-[var(--cream)]">
                {receiptFile?.type === 'application/pdf' ? (
                  <div className="flex h-36 items-center justify-center text-[var(--green-700)] font-semibold">
                    PDF ready: {receiptFile.name}
                  </div>
                ) : (
                  <img
                    src={receiptPreview}
                    alt="Receipt preview"
                    className="max-h-52 w-full object-contain"
                  />
                )}
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <span className="small inline-flex items-center gap-1.5 font-medium text-[var(--green-700)]">
                  <Check className="h-4 w-4" strokeWidth={2} />
                  Receipt attached
                </span>
                <button
                  type="button"
                  onClick={() => galleryRef.current?.click()}
                  className="min-h-[44px] text-[14px] font-semibold text-[var(--green-700)] hover:underline"
                >
                  Change photo
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => cameraRef.current?.click()}
                className="flex min-h-[140px] w-full flex-col items-center justify-center gap-2 rounded-[20px] border-2 border-dashed bg-white px-4 py-6 text-center transition-colors hover:border-[var(--green-700)]"
                style={{
                  borderColor: errors.receipt ? 'var(--danger)' : 'var(--line)',
                }}
              >
                <span
                  className="flex h-12 w-12 items-center justify-center rounded-full"
                  style={{ backgroundColor: 'var(--green-50)', color: 'var(--green-700)' }}
                >
                  <Camera className="h-6 w-6" strokeWidth={1.75} />
                </span>
                <span className="body-strong text-[var(--ink)]">Take photo of receipt</span>
              </button>
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => galleryRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-[15px] font-semibold text-[var(--green-700)] hover:underline"
                >
                  <ImagePlus className="h-4 w-4" strokeWidth={1.75} />
                  Choose from gallery
                </button>
              </div>
            </div>
          )}

          {qualityWarning && (
            <p
              role="status"
              className="small mt-2 flex items-center gap-1.5 rounded-[10px] px-3 py-2 font-medium"
              style={{ backgroundColor: 'var(--gold-50)', color: 'var(--gold-ink)' }}
            >
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{qualityWarning}</span>
            </p>
          )}
          {errors.receipt && (
            <p role="alert" className="small mt-1.5 flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{errors.receipt}</span>
            </p>
          )}
        </div>

        {/* 2. Amount (prefilled, numeric keypad, UGX fixed outside) */}
        <div>
          <label htmlFor="deposit-amount" className="label block text-[var(--ink)]">
            Amount
          </label>
          <div className="mt-1.5 flex items-stretch">
            <span className="flex items-center rounded-l-[12px] border border-r-0 border-[var(--line)] bg-[var(--cream)] px-3.5 text-[15px] font-semibold text-[var(--ink-muted)]">
              UGX
            </span>
            <input
              ref={amountRef}
              id="deposit-amount"
              type="text"
              inputMode="numeric"
              value={amountInput}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '');
                setAmountInput(digits ? formatUgxNumber(Number(digits)) : '');
                setAmountTouchedByUser(true);
                setCustomLines(null);
                setDuplicateWarning(null);
              }}
              onBlur={() => {
                if (numericAmount <= 0) {
                  setErrors((p) => ({ ...p, amount: 'Enter the amount on the receipt.' }));
                } else if (errors.amount) {
                  setErrors((p) => ({ ...p, amount: undefined }));
                }
              }}
              className={`fs-input rounded-l-none text-right text-[20px] font-bold tabular-nums ${
                errors.amount ? 'fs-input-error' : ''
              }`}
            />
          </div>
          {errors.amount ? (
            <p role="alert" className="small mt-1.5 flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{errors.amount}</span>
            </p>
          ) : dueHelper ? (
            <p className="small mt-1 text-[var(--ink-muted)]">{dueHelper}</p>
          ) : null}
        </div>

        {/* 3. Date paid chip + 4. "Paying for someone else?" text link */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setDatePickerOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--line)] bg-white px-4 py-2 text-[15px] font-semibold text-[var(--ink)] hover:border-[var(--green-700)]"
          >
            <Calendar className="h-4 w-4 text-[var(--green-700)]" strokeWidth={1.75} />
            <span>
              {paidOn === data.todayIso ? `Today · ${formatShortDate(paidOn)}` : formatShortDate(paidOn || data.todayIso)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (forSomeoneElse) {
                setForSomeoneElse(false);
                setBeneficiaryMembershipId(data.session.membershipId ?? '');
                setCustomLines(null);
              } else {
                setForSomeoneElse(true);
              }
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-[14px] font-semibold text-[var(--green-700)] hover:underline"
          >
            <Users className="h-4 w-4" strokeWidth={1.75} />
            {forSomeoneElse ? 'Paying for myself' : 'Paying for someone else?'}
          </button>
        </div>

        {forSomeoneElse && (
          <div>
            <label htmlFor="beneficiary-select" className="label block text-[var(--ink)]">
              Paying for
            </label>
            <select
              id="beneficiary-select"
              value={beneficiaryMembershipId}
              onChange={(e) => {
                setBeneficiaryMembershipId(e.target.value);
                setCustomLines(null);
              }}
              className="fs-input mt-1.5"
            >
              {data.memberPicker.map((m) => (
                <option key={m.membershipId} value={m.membershipId}>
                  {m.fullName}
                  {m.membershipId === data.session.membershipId ? ' (You)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 5. Where it goes: read-only summary with Change link */}
        <div
          className="fs-card p-4"
          style={{ borderColor: errors.lines ? 'var(--danger)' : undefined }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="label text-[var(--ink-muted)]">Where it goes</span>
            <button
              type="button"
              onClick={() => setSplitEditorOpen(true)}
              className="min-h-[36px] text-[14px] font-semibold text-[var(--green-700)] hover:underline"
            >
              Change
            </button>
          </div>

          <div className="mt-2 divide-y divide-[var(--line)]">
            {activeLines.length === 0 ? (
              <p className="small py-2 text-[var(--ink-muted)]">Enter an amount to see where it goes.</p>
            ) : (
              activeLines.map((line, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 py-2">
                  <span className="body text-[var(--ink)]">{formatLineLabel(line)}</span>
                  <span className="body-strong tabular-nums text-[var(--ink)]">
                    {formatUgx(line.amount)}
                  </span>
                </div>
              ))
            )}
          </div>

          {livePreviewText && (
            <p className="small mt-2.5 text-[var(--green-700)] font-medium">{livePreviewText}</p>
          )}
          {errors.lines && (
            <p role="alert" className="small mt-2 flex items-center gap-1.5 text-[var(--danger)]">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{errors.lines}</span>
            </p>
          )}
        </div>

        {/* Non-blocking duplicate warning (UX §6) */}
        {duplicateWarning && (
          <div
            role="alert"
            className="rounded-[14px] border p-4"
            style={{
              backgroundColor: 'var(--gold-50)',
              borderColor: 'rgba(122, 82, 0, 0.3)',
              color: 'var(--gold-ink)',
            }}
          >
            <p className="body-strong">{duplicateWarning}</p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => submitDeposit(true)}
                className="btn-primary flex-1"
              >
                Send anyway
              </button>
              <button
                type="button"
                onClick={() => setDuplicateWarning(null)}
                className="btn-secondary flex-1"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {errors.form && (
          <p role="alert" className="small flex items-center gap-1.5 text-[var(--danger)]">
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{errors.form}</span>
          </p>
        )}
      </div>

      {/* Sticky primary submit button in thumb zone */}
      <div className="pb-safe fixed inset-x-0 bottom-0 z-20 border-t border-[var(--line)] bg-[var(--cream)]/95 px-4 pt-3 backdrop-blur-sm">
        <div className="mx-auto max-w-[480px]">
          <button
            type="button"
            onClick={() => submitDeposit(false)}
            className="btn-primary w-full"
          >
            {submitting
              ? 'Sending…'
              : fixDepositId
                ? 'Resend deposit'
                : 'Send deposit'}
          </button>
        </div>
      </div>

      {/* Date paid bottom sheet (future dates cannot be picked) */}
      <BottomSheet
        open={datePickerOpen}
        onClose={() => setDatePickerOpen(false)}
        title="Date paid"
        subtitle="Future dates cannot be picked."
      >
        <div className="space-y-4">
          <input
            type="date"
            value={paidOn}
            max={data.todayIso}
            min={`${data.fiscalYear.year}-01-01`}
            onChange={(e) => {
              if (e.target.value && e.target.value <= data.todayIso) {
                setPaidOn(e.target.value);
                setCustomLines(null);
              }
            }}
            className="fs-input"
          />
          <button
            type="button"
            onClick={() => setDatePickerOpen(false)}
            className="btn-primary w-full"
          >
            Done
          </button>
        </div>
      </BottomSheet>

      {/* Split editor bottom sheet */}
      <SplitEditorSheet
        open={splitEditorOpen}
        onClose={() => setSplitEditorOpen(false)}
        totalAmount={numericAmount}
        initialLines={activeLines}
        defaultMembershipId={beneficiaryMembershipId}
        members={data.memberPicker}
        loans={data.loans
          .filter((l) => l.status === 'active' && l.schedule.totalOwed > 0)
          .map((l) => ({
            id: l.id,
            label: `${formatShortDate(l.disbursedOn)} loan (${formatUgx(l.schedule.totalOwed)} owed)`,
          }))}
        onSave={(lines) => {
          setCustomLines(lines);
          setErrors((p) => ({ ...p, lines: undefined }));
        }}
      />
    </AppShell>
  );
}

export default function AddDepositPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[var(--cream)]" />}>
      <AddDepositInner />
    </Suspense>
  );
}
