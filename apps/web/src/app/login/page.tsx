'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { BottomSheet } from '@/components/BottomSheet';

function validateIdentifier(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed) return 'Enter your phone number or email.';
  if (!trimmed.includes('@')) {
    const digits = trimmed.replace(/\D/g, '');
    const normalized = digits.startsWith('256') && digits.length === 12 ? `0${digits.slice(3)}` : digits;
    if (!/^0\d{9}$/.test(normalized)) {
      return 'Phone numbers have 10 digits, like 0772 123 456.';
    }
  }
  return null;
}

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ identifier?: string; password?: string; form?: string }>({});
  const [submitting, setSubmitting] = useState(false);

  // Reset password bottom sheet
  const [resetOpen, setResetOpen] = useState(false);
  const [resetId, setResetId] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPw, setResetNewPw] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [resetErr, setResetErr] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);

  const idRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: { identifier?: string; password?: string } = {};
    const idErr = validateIdentifier(identifier);
    if (idErr) nextErrors.identifier = idErr;
    if (!password) nextErrors.password = 'Enter your password.';

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.identifier) idRef.current?.focus();
      else if (nextErrors.password) pwRef.current?.focus();
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.field === 'identifier') {
          setErrors({ identifier: data.error });
          idRef.current?.focus();
        } else {
          setErrors({ password: data.error ?? "That password doesn't match. Try again or reset it." });
          pwRef.current?.focus();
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

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetErr(null);
    setResetBusy(true);
    try {
      const res = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request', identifier: resetId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResetErr(data.error ?? 'Could not send reset code.');
        return;
      }
      setResetMsg(
        data.devResetCode
          ? `${data.message} (Code: ${data.devResetCode})`
          : data.message,
      );
      if (data.hasEmail || data.devResetCode) {
        setResetStep('confirm');
      }
    } finally {
      setResetBusy(false);
    }
  };

  const handleResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetErr(null);
    setResetBusy(true);
    try {
      const res = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm', token: resetCode, newPassword: resetNewPw }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResetErr(data.error ?? 'Could not update password.');
        return;
      }
      setResetOpen(false);
      setResetStep('request');
      setResetMsg(null);
      setResetCode('');
      setResetNewPw('');
      setErrors({});
    } finally {
      setResetBusy(false);
    }
  };

  const problemCount = [errors.identifier, errors.password].filter(Boolean).length;

  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--cream)] px-4 py-10">
      <div className="mx-auto w-full max-w-[420px]">
        <div className="mb-10 flex flex-col items-center text-center">
          <img
            src="/brand/famsaving-logo-stacked.svg"
            alt="FamSaving"
            className="h-24 w-auto"
            width={144}
            height={96}
          />
          <p className="small mt-3 text-[var(--ink-muted)]">Save together. Grow together.</p>
        </div>

        <div className="fs-card p-5 sm:p-6">
          <h1 className="title text-[var(--ink)]">Sign in</h1>

          {problemCount > 1 && (
            <div
              role="alert"
              className="mt-4 rounded-[12px] border px-3.5 py-2.5 text-[14px] font-semibold"
              style={{ borderColor: 'rgba(180,35,24,0.35)', color: 'var(--danger)', backgroundColor: 'var(--white)' }}
            >
              {problemCount} things to fix below.
            </div>
          )}

          {errors.form && (
            <p role="alert" className="small mt-4 flex items-center gap-1.5 font-medium text-[var(--danger)]">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{errors.form}</span>
            </p>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
            <div>
              <label htmlFor="login-identifier" className="label block text-[var(--ink)]">
                Phone number or email
              </label>
              <input
                ref={idRef}
                id="login-identifier"
                type="text"
                autoComplete="username"
                placeholder="0772 123 456"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                onBlur={() => {
                  if (identifier.trim()) {
                    const err = validateIdentifier(identifier);
                    setErrors((prev) => ({ ...prev, identifier: err ?? undefined }));
                  }
                }}
                className={`fs-input mt-1.5 ${errors.identifier ? 'fs-input-error' : ''}`}
              />
              {errors.identifier && (
                <p role="alert" className="small mt-1.5 flex items-center gap-1.5 text-[var(--danger)]">
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errors.identifier}</span>
                </p>
              )}
            </div>

            <div>
              <label htmlFor="login-password" className="label block text-[var(--ink)]">
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  ref={pwRef}
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`fs-input pr-12 ${errors.password ? 'fs-input-error' : ''}`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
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

            <button type="submit" className="btn-primary mt-2 w-full">
              {submitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between text-[14px]">
            <button
              type="button"
              onClick={() => {
                setResetId(identifier);
                setResetOpen(true);
              }}
              className="min-h-[44px] font-semibold text-[var(--green-700)] hover:underline"
            >
              Reset password
            </button>
            <Link
              href="/signup"
              className="inline-flex min-h-[44px] items-center font-semibold text-[var(--green-700)] hover:underline"
            >
              Join the group
            </Link>
          </div>
        </div>
      </div>

      <BottomSheet
        open={resetOpen}
        onClose={() => {
          setResetOpen(false);
          setResetErr(null);
        }}
        title="Reset password"
      >
        {resetStep === 'request' ? (
          <form onSubmit={handleResetRequest} className="space-y-4">
            <p className="small text-[var(--ink-muted)]">
              Enter your phone number or email. If you have an email on file, we will send a reset code.
            </p>
            <div>
              <label htmlFor="reset-id" className="label block text-[var(--ink)]">
                Phone number or email
              </label>
              <input
                id="reset-id"
                type="text"
                value={resetId}
                onChange={(e) => setResetId(e.target.value)}
                className="fs-input mt-1.5"
                placeholder="0772 123 456"
              />
            </div>
            {resetErr && (
              <p className="small flex items-center gap-1.5 text-[var(--danger)]">
                <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>{resetErr}</span>
              </p>
            )}
            {resetMsg && <p className="small text-[var(--green-700)]">{resetMsg}</p>}
            <button type="submit" disabled={resetBusy} className="btn-primary w-full">
              {resetBusy ? 'Sending…' : 'Send reset code'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleResetConfirm} className="space-y-4">
            {resetMsg && (
              <p className="small rounded-[12px] bg-[var(--green-50)] px-3 py-2 text-[var(--green-900)]">
                {resetMsg}
              </p>
            )}
            <div>
              <label htmlFor="reset-code" className="label block text-[var(--ink)]">
                Reset code
              </label>
              <input
                id="reset-code"
                type="text"
                inputMode="numeric"
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value)}
                className="fs-input mt-1.5"
              />
            </div>
            <div>
              <label htmlFor="reset-pw" className="label block text-[var(--ink)]">
                New password
              </label>
              <input
                id="reset-pw"
                type="password"
                value={resetNewPw}
                onChange={(e) => setResetNewPw(e.target.value)}
                className="fs-input mt-1.5"
              />
            </div>
            {resetErr && (
              <p className="small flex items-center gap-1.5 text-[var(--danger)]">
                <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>{resetErr}</span>
              </p>
            )}
            <button type="submit" disabled={resetBusy} className="btn-primary w-full">
              {resetBusy ? 'Saving…' : 'Save new password'}
            </button>
          </form>
        )}
      </BottomSheet>
    </div>
  );
}
