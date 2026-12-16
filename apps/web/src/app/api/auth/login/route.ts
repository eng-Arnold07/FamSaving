import { NextRequest, NextResponse } from 'next/server';
import { adminPool } from '@/lib/db';
import { createSessionCookie, normalizeUgandaPhone, verifyPassword } from '@/lib/auth';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const identifier = String(body.identifier ?? '').trim();
    const password = String(body.password ?? '');

    if (!identifier || !password) {
      return NextResponse.json(
        { error: 'Enter your phone number or email and password.' },
        { status: 400 },
      );
    }

    const isEmail = identifier.includes('@');
    let lookupValue = identifier.toLowerCase();

    if (!isEmail) {
      const phoneCheck = normalizeUgandaPhone(identifier);
      if (!phoneCheck.ok) {
        return NextResponse.json({ error: phoneCheck.error, field: 'identifier' }, { status: 400 });
      }
      lookupValue = phoneCheck.normalized;
    }

    const res = await adminPool.query(
      isEmail
        ? `SELECT id, group_id, password_hash FROM profiles WHERE lower(email) = $1 LIMIT 1`
        : `SELECT id, group_id, password_hash FROM profiles WHERE phone = $1 LIMIT 1`,
      [lookupValue],
    );

    if (res.rows.length === 0) {
      return NextResponse.json(
        { error: "That password doesn't match. Try again or reset it.", field: 'password' },
        { status: 401 },
      );
    }

    const user = res.rows[0];
    if (!verifyPassword(password, user.password_hash)) {
      return NextResponse.json(
        { error: "That password doesn't match. Try again or reset it.", field: 'password' },
        { status: 401 },
      );
    }

    await createSessionCookie(user.id, user.group_id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Login error:', err);
    return NextResponse.json({ error: 'Could not sign in right now. Try again.' }, { status: 500 });
  }
}
