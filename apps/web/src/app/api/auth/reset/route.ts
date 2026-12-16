import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { adminPool } from '@/lib/db';
import { hashPassword, normalizeUgandaPhone } from '@/lib/auth';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const action = String(body.action ?? 'request');

    if (action === 'confirm') {
      const token = String(body.token ?? '').trim();
      const newPassword = String(body.newPassword ?? '');
      if (!token || newPassword.length < 6) {
        return NextResponse.json(
          { error: 'Use a valid reset code and a password of at least 6 characters.' },
          { status: 400 },
        );
      }
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const res = await adminPool.query(
        `SELECT id FROM profiles WHERE password_reset_token = $1 AND password_reset_expires_at > now() LIMIT 1`,
        [tokenHash],
      );
      if (res.rows.length === 0) {
        return NextResponse.json(
          { error: 'That reset code expired. Ask for a new one.' },
          { status: 400 },
        );
      }
      await adminPool.query(
        `UPDATE profiles SET password_hash = $1, password_reset_token = NULL, password_reset_expires_at = NULL WHERE id = $2`,
        [hashPassword(newPassword), res.rows[0].id],
      );
      return NextResponse.json({ ok: true, message: 'Password updated. Sign in with your new password.' });
    }

    const identifier = String(body.identifier ?? '').trim();
    if (!identifier) {
      return NextResponse.json({ error: 'Enter your phone number or email.' }, { status: 400 });
    }

    const isEmail = identifier.includes('@');
    let lookup = identifier.toLowerCase();
    if (!isEmail) {
      const p = normalizeUgandaPhone(identifier);
      if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
      lookup = p.normalized;
    }

    const res = await adminPool.query(
      isEmail
        ? `SELECT id, email FROM profiles WHERE lower(email) = $1 LIMIT 1`
        : `SELECT id, email FROM profiles WHERE phone = $1 LIMIT 1`,
      [lookup],
    );

    if (res.rows.length > 0) {
      const rawCode = crypto.randomInt(100000, 999999).toString();
      const tokenHash = crypto.createHash('sha256').update(rawCode).digest('hex');
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await adminPool.query(
        `UPDATE profiles SET password_reset_token = $1, password_reset_expires_at = $2 WHERE id = $3`,
        [tokenHash, expiresAt.toISOString(), res.rows[0].id],
      );
      return NextResponse.json({
        ok: true,
        hasEmail: Boolean(res.rows[0].email),
        message: res.rows[0].email
          ? 'We prepared a reset code for your email.'
          : 'No email on file. Ask a treasurer to help reset your password.',
        // Returned only in local development for testing without SMTP
        ...(process.env.NODE_ENV !== 'production' ? { devResetCode: rawCode } : {}),
      });
    }

    return NextResponse.json({
      ok: true,
      message: 'If that account has an email on file, a reset code is on the way.',
    });
  } catch (err) {
    console.error('Reset error:', err);
    return NextResponse.json({ error: 'Could not start password reset.' }, { status: 500 });
  }
}
