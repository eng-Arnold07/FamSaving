import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { isCloudflareWorkersRuntime } from './cf-env';
import { adminPool } from './db';

export const SESSION_COOKIE_NAME = 'famsaving_session';
export const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60; // 90 days per UX guidelines

export function normalizeUgandaPhone(raw: string): { ok: true; normalized: string } | { ok: false; error: string } {
  const digits = raw.replace(/\D/g, '');
  let normalized = digits;
  if (digits.startsWith('256') && digits.length === 12) {
    normalized = `0${digits.slice(3)}`;
  }
  if (!/^0\d{9}$/.test(normalized)) {
    return {
      ok: false,
      error: 'Phone numbers have 10 digits, like 0772 123 456.',
    };
  }
  return { ok: true, normalized };
}

export function formatPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  return phone;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createSessionCookie(profileId: string, groupId: string): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);

  await adminPool.query(
    `INSERT INTO sessions (group_id, profile_id, token_hash, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $2)`,
    [groupId, profileId, tokenHash, expiresAt.toISOString()],
  );

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isCloudflareWorkersRuntime() || process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });

  return rawToken;
}

export async function destroyCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    await adminPool.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
  }
  cookieStore.delete(SESSION_COOKIE_NAME);
}

export interface AuthSession {
  profileId: string;
  groupId: string;
  groupName: string;
  inviteCode: string;
  fullName: string;
  phone: string;
  email: string | null;
  nextOfKinName: string | null;
  nextOfKinPhone: string | null;
  avatarPath: string | null;
  fiscalYearId: string;
  fiscalYear: number;
  fiscalYearStatus: 'open' | 'closing' | 'closed';
  availableYears: Array<{ id: string; year: number; status: 'open' | 'closing' | 'closed' }>;
  membershipId: string | null;
  role: 'member' | 'treasurer';
  isTreasurer: boolean;
  membershipStatus: 'pending' | 'active' | 'left' | null;
  monthlyCommitment: number;
  pendingDepositsCount: number;
  unreadNotificationsCount: number;
}

export async function getAuthSession(requestedYear?: number | null): Promise<AuthSession | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const sessionRes = await adminPool.query(
    `SELECT s.profile_id, s.group_id, g.name AS group_name, g.invite_code,
            p.full_name, p.phone, p.email, p.next_of_kin_name, p.next_of_kin_phone, p.avatar_path
     FROM sessions s
     JOIN profiles p ON p.id = s.profile_id
     JOIN groups g ON g.id = s.group_id
     WHERE s.token_hash = $1 AND s.expires_at > now()
     LIMIT 1`,
    [tokenHash],
  );

  if (sessionRes.rows.length === 0) {
    return null;
  }

  const row = sessionRes.rows[0];
  const fyRes = await adminPool.query(
    `SELECT id, year, status FROM fiscal_years WHERE group_id = $1 ORDER BY year DESC`,
    [row.group_id],
  );
  const availableYears = fyRes.rows.map((r) => ({
    id: r.id as string,
    year: Number(r.year),
    status: r.status as 'open' | 'closing' | 'closed',
  }));

  if (availableYears.length === 0) return null;

  const activeFy =
    (requestedYear ? availableYears.find((y) => y.year === requestedYear) : null) ??
    availableYears.find((y) => y.status !== 'closed') ??
    availableYears[0];

  const memRes = await adminPool.query(
    `SELECT id, role, status, monthly_commitment
     FROM memberships
     WHERE profile_id = $1 AND fiscal_year_id = $2
     LIMIT 1`,
    [row.profile_id, activeFy.id],
  );

  // Also check if user is a treasurer in the current open year (so they can inspect closed years as treasurer)
  const openFy = availableYears.find((y) => y.status !== 'closed') ?? availableYears[0];
  const openMemRes =
    openFy.id === activeFy.id
      ? memRes
      : await adminPool.query(
          `SELECT id, role, status, monthly_commitment
           FROM memberships
           WHERE profile_id = $1 AND fiscal_year_id = $2
           LIMIT 1`,
          [row.profile_id, openFy.id],
        );

  const mem = memRes.rows[0] ?? null;
  const openMem = openMemRes.rows[0] ?? null;
  const isTreasurer =
    (mem?.role === 'treasurer' && mem?.status === 'active') ||
    (openMem?.role === 'treasurer' && openMem?.status === 'active');

  let pendingDepositsCount = 0;
  if (isTreasurer) {
    const pRes = await adminPool.query(
      `SELECT COUNT(*)::int AS cnt FROM deposits WHERE fiscal_year_id = $1 AND status = 'pending'`,
      [openFy.id],
    );
    pendingDepositsCount = Number(pRes.rows[0]?.cnt ?? 0);
  }

  const notifRes = await adminPool.query(
    `SELECT COUNT(*)::int AS cnt FROM notifications WHERE profile_id = $1 AND read_at IS NULL`,
    [row.profile_id],
  );

  return {
    profileId: row.profile_id,
    groupId: row.group_id,
    groupName: row.group_name,
    inviteCode: row.invite_code,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    nextOfKinName: row.next_of_kin_name,
    nextOfKinPhone: row.next_of_kin_phone,
    avatarPath: row.avatar_path,
    fiscalYearId: activeFy.id,
    fiscalYear: activeFy.year,
    fiscalYearStatus: activeFy.status,
    availableYears,
    membershipId: mem?.id ?? null,
    role: isTreasurer ? 'treasurer' : 'member',
    isTreasurer,
    membershipStatus: mem?.status ?? null,
    monthlyCommitment: Number(mem?.monthly_commitment ?? openMem?.monthly_commitment ?? 100_000),
    pendingDepositsCount,
    unreadNotificationsCount: Number(notifRes.rows[0]?.cnt ?? 0),
  };
}
