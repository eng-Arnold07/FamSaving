'use client';

import React, { Suspense, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, Eye, EyeOff, Minus, Plus } from 'lucide-react';
import { formatUgx } from '@famsaving/engine';

function validatePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  const normalized = digits.startsWith('256') && digits.length === 12 ? `0${digits.slice(3)}` : digits;
  if (!/^0\d{9}$/.test(normalized)) {
    return 'Phone numbers have 10 digits, like 0772 123 456.';
  }
  return null;
}

const PRESETS = [
  { label: '100K', amount: 100_000 },
  { label: '200K', amount: 200_000 },
  { label: '300K', amount: 300_000 },
];

function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const inviteFromLink = params.get('invite')?.trim() ?? '';

  const [step, setStep] = useState<1 | 2>(1);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [inviteCode, setInviteCode] = useState(inviteFromLink);

  const [commitment, setCommitment] = useState(100_000);
  const [customMode, setCustomMode] = useState(false);

  const [errors, setErrors] = useState<{
    fullName?: string;
    phone?: string;
    password?: string;
    inviteCode?: string;
    form?: string;
  }>({});
  const [submitting, setSubmitting] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const inviteRef = useRef<HTMLInputElement>(null);

  const validateStep1 = () => {
    const next: typeof errors = {};
    if (fullName.trim().length < 2) next.fullName = 'Enter your full name.';
    const pErr = validatePhone(phone);
    if (pErr) next.phone = pErr;
    if (password.length < 6) next.password = 'Use at least 6 characters for your password.';
    if (!inviteCode.trim()) next.inviteCode = 'Enter the group invite code.';
    setErrors(next);
    if (next.fullName) nameRef.current?.focus();
    else if (next.phone) phoneRef.current?.focus();
    else if (next.password) pwRef.current?.focus();
    else if (next.inviteCode) inviteRef.current?.focus();
    return Object.keys(next).length === 0;
  };

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    if (validateStep1()) {
      setStep(2);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrors({});
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: phone.trim(),
          password,
          inviteCode: inviteCode.trim(),
          monthlyCommitment: commitment,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const field = data.field as string | undefined;
        if (field === 'fullName' || field === 'phone' || field === 'password' || field === 'inviteCode') {
          setStep(1);
          setErrors({ [field]: data.error });
        } else {
          setErrors({ form: data.error ?? 'Could not create your account.' });
        }
        return;
      }
      router.replace('/');
      router.refresh();
    } catch {
      setErrors({ form: 'Could not reach FamSaving. Check your connection.' });
    } finally {
      setSubmitting(false);
    }
  };

  const step1ProblemCount = [errors.fullName, errors.phone, errors.password, errors.inviteCode].filter(Boolean).length;

  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--cream)] px-4 py-8">
      <div className="mx-auto w-full max-w-[420px]">
        <div className="mb-8 flex flex-col items-center">
          <img
            src="/brand/famsaving-logo-horizontal.svg"
            alt="FamSaving"
            className="h-9 w-auto"
            width={168}
            height={36}
          />
        </div>

        <div className="fs-card p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <span className="label text-[var(--green-700)]">Step {step} of 2</span>
            {step === 2 && (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex min-h-[44px] items-center gap-1 text-[14px] font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)]"
              >
                <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
                Back
              </button>
            )}
          </div>

          {step === 1 ? (
            <form onSubmit={handleNext} noValidate className="mt-2 space-y-4">
              <h1 className="title text-[var(--ink)]">Join your group</h1>

              {step1ProblemCount > 1 && (
                <div
                  role="alert"
                  className="rounded-[12px] border px-3.5 py-2.5 text-[14px] font-semibold"
                  style={{ borderColor: 'rgba(180,35,24,0.35)', color: 'var(--danger)' }}
                >
                  {step1ProblemCount} things to fix below.
                </div>
              )}

              <div>
                <label htmlFor="signup-name" className="label block text-[var(--ink)]">
                  Full name
                </label>
                <input
                  ref={nameRef}
                  id="signup-name"
                  type="text"
                  autoComplete="name"
                  placeholder="Your name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  onBlur={() => {
                    if (fullName.trim().length > 0 && fullName.trim().length < 2) {
                      setErrors((p) => ({ ...p, fullName: 'Enter your full name.' }));
                    } else if (errors.fullName) {
                      setErrors((p) => ({ ...p, fullName: undefined }));
                    }
                  }}
                  className={`fs-input mt-1.5 ${errors.fullName ? 'fs-input-error' : ''}`}
                />
                {errors.fullName && (
                  <p role="alert" className="small mt-1.5 flex items-center gap-1.5 text-[var(--danger)]">
                    <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>{errors.fullName}</span>
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="signup-phone" className="label block text-[var(--ink)]">
                  Phone number
                </label>
                <input
                  ref={phoneRef}
                  id="signup-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="0772 123 456"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  onBlur={() => {
                    if (phone.trim()) {
                      setErrors((p) => ({ ...p, phone: validatePhone(phone) ?? undefined }));
                    }
                  }}
                  className={`fs-input mt-1.5 ${errors.phone ? 'fs-input-error' : ''}`}
                />
                {errors.phone && (
                  <p role="alert" className="small mt-1.5 flex items-center gap-1.5 text-[var(--danger)]">
                    <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>{errors.phone}</span>
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="signup-password" className="label block text-[var(--ink)]">
                  Password
                </label>
                <div className="relative mt-1.5">
                  <input
                    ref={pwRef}
                    id="signup-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onBlur={() => {
                      if (password.length > 0 && password.length < 6) {
                        setErrors((p) => ({ ...p, password: 'Use at least 6 characters for your password.' }));
                      } else if (errors.password) {
                        setErrors((p) => ({ ...p, password: undefined }));
                      }
                    }}
                    className={`fs-input pr-12 ${errors.password ? 'fs-input-error' : ''}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-[var(--ink-muted)]"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" strokeWidth={1.75} /> : <Eye className="h-5 w-5" strokeWidth={1.75} />}
                  </button>
                </div>
                {errors.password && (
                  <p role="alert" className="small mt-1.5 flex items-center gap-1.5 text-[var(--danger)]">
                    <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>{errors.password}</span>
                  </p>
                )}
              </div>

              {/* Invite code shown ONLY if not filled from the invite link */}
              {!inviteFromLink && (
                <div>
                  <label htmlFor="signup-invite" className="label block text-[var(--ink)]">
                    Invite code
                  </label>
                  <input
                    ref={inviteRef}
                    id="signup-invite"
                    type="text"
                    placeholder="Ask a treasurer for the code"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                    className={`fs-input mt-1.5 uppercase ${errors.inviteCode ? 'fs-input-error' : ''}`}
                  />
                  {errors.inviteCode && (
                    <p role="alert" className="small mt-1.5 flex items-center gap-1.5 text-[var(--danger)]">
                      <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>{errors.inviteCode}</span>
                    </p>
                  )}
                </div>
              )}

              <button type="submit" className="btn-primary w-full">
                Continue
              </button>

              <p className="small pt-1 text-center text-[var(--ink-muted)]">
                Already have an account?{' '}
                <Link href="/login" className="font-semibold text-[var(--green-700)] hover:underline">
                  Sign in
                </Link>
              </p>
            </form>
          ) : (
            <form onSubmit={handleCreate} className="mt-2 space-y-5">
              <div>
                <h1 className="title text-[var(--ink)]">Monthly saving</h1>
                <p className="small mt-1 text-[var(--ink-muted)]">
                  How much will you save each month this year?
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {PRESETS.map((p) => {
                  const selected = !customMode && commitment === p.amount;
                  return (
                    <button
                      key={p.amount}
                      type="button"
                      onClick={() => {
                        setCustomMode(false);
                        setCommitment(p.amount);
                      }}
                      className="flex min-h-[64px] flex-col items-center justify-center rounded-[14px] border-2 px-3 py-3 text-center transition-colors"
                      style={{
                        borderColor: selected ? 'var(--green-700)' : 'var(--line)',
                        backgroundColor: selected ? 'var(--green-50)' : 'var(--white)',
                      }}
                    >
                      <span className="heading text-[var(--ink)]">{p.label}</span>
                      <span className="small text-[var(--ink-muted)]">a month</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setCustomMode(true);
                    if (commitment < 400_000) setCommitment(400_000);
                  }}
                  className="flex min-h-[64px] flex-col items-center justify-center rounded-[14px] border-2 px-3 py-3 text-center transition-colors"
                  style={{
                    borderColor: customMode ? 'var(--green-700)' : 'var(--line)',
                    backgroundColor: customMode ? 'var(--green-50)' : 'var(--white)',
                  }}
                >
                  <span className="heading text-[var(--ink)]">Other</span>
                  <span className="small text-[var(--ink-muted)]">in 100K steps</span>
                </button>
              </div>

              {customMode && (
                <div className="flex items-center justify-between rounded-[14px] border border-[var(--line)] bg-[var(--cream)] px-3 py-2.5">
                  <button
                    type="button"
                    aria-label="Decrease monthly saving by 100,000"
                    onClick={() => setCommitment((c) => Math.max(100_000, c - 100_000))}
                    className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[var(--line)] bg-white text-[var(--ink)]"
                  >
                    <Minus className="h-5 w-5" strokeWidth={1.75} />
                  </button>
                  <span className="heading tabular-nums text-[var(--ink)]">{formatUgx(commitment)}</span>
                  <button
                    type="button"
                    aria-label="Increase monthly saving by 100,000"
                    onClick={() => setCommitment((c) => c + 100_000)}
                    className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[var(--line)] bg-white text-[var(--ink)]"
                  >
                    <Plus className="h-5 w-5" strokeWidth={1.75} />
                  </button>
                </div>
              )}

              {errors.form && (
                <p role="alert" className="small flex items-center gap-1.5 text-[var(--danger)]">
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errors.form}</span>
                </p>
              )}

              <button type="submit" disabled={submitting} className="btn-primary w-full">
                {submitting ? 'Creating account…' : `Join with ${formatUgx(commitment)}`}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[var(--cream)]" />}>
      <SignupForm />
    </Suspense>
  );
}
