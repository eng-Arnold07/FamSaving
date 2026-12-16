import { NextRequest, NextResponse } from 'next/server';
import { withAdminDb } from '@/lib/db';
import { createSessionCookie, hashPassword, normalizeUgandaPhone } from '@/lib/auth';
import { getEffectiveCurrentMonth } from '@/lib/kampala';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const fullName = String(body.fullName ?? '').trim();
    const rawPhone = String(body.phone ?? '').trim();
    const password = String(body.password ?? '');
    const inviteCode = String(body.inviteCode ?? '').trim().toUpperCase();
    const monthlyCommitment = Number(body.monthlyCommitment ?? 100_000);

    if (fullName.length < 2) {
      return NextResponse.json(
        { error: 'Enter your full name.', field: 'fullName' },
        { status: 400 },
      );
    }

    const phoneCheck = normalizeUgandaPhone(rawPhone);
    if (!phoneCheck.ok) {
      return NextResponse.json({ error: phoneCheck.error, field: 'phone' }, { status: 400 });
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: 'Use at least 6 characters for your password.', field: 'password' },
        { status: 400 },
      );
    }

    if (!inviteCode) {
      return NextResponse.json(
        { error: 'Enter the group invite code.', field: 'inviteCode' },
        { status: 400 },
      );
    }

    const created = await withAdminDb(async (client) => {
      const grpRes = await client.query(
        `SELECT id FROM groups WHERE upper(invite_code) = $1 LIMIT 1`,
        [inviteCode],
      );
      if (grpRes.rows.length === 0) {
        return { error: 'That invite code does not match our group.', field: 'inviteCode', status: 400 } as const;
      }
      const groupId: string = grpRes.rows[0].id;

      const existing = await client.query(`SELECT id FROM profiles WHERE phone = $1 LIMIT 1`, [
        phoneCheck.normalized,
      ]);
      if (existing.rows.length > 0) {
        return {
          error: 'This number already has an account. Sign in instead.',
          field: 'phone',
          status: 409,
        } as const;
      }

      const fyRes = await client.query(
        `SELECT id, year, status, min_commitment, share_unit
         FROM fiscal_years
         WHERE group_id = $1 AND status = 'open'
         ORDER BY year DESC LIMIT 1`,
        [groupId],
      );
      if (fyRes.rows.length === 0) {
        return { error: 'No open savings year right now.', field: 'inviteCode', status: 400 } as const;
      }
      const fy = fyRes.rows[0];
      const minCommit = Number(fy.min_commitment);
      const shareUnit = Number(fy.share_unit);
      if (
        !Number.isInteger(monthlyCommitment) ||
        monthlyCommitment < minCommit ||
        monthlyCommitment % shareUnit !== 0
      ) {
        return {
          error: `Pick a monthly saving in steps of UGX ${shareUnit.toLocaleString('en-US')}.`,
          field: 'monthlyCommitment',
          status: 400,
        } as const;
      }

      const pwHash = hashPassword(password);
      const profRes = await client.query(
        `INSERT INTO profiles (group_id, full_name, phone, password_hash)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [groupId, fullName, phoneCheck.normalized, pwHash],
      );
      const profileId: string = profRes.rows[0].id;

      const joinedMonth = getEffectiveCurrentMonth(Number(fy.year), String(fy.status));
      await client.query(`SELECT set_config('app.current_profile_id', $1, true)`, [profileId]);
      await client.query(
        `INSERT INTO memberships (group_id, profile_id, fiscal_year_id, role, monthly_commitment, status, joined_month, created_by)
         VALUES ($1, $2, $3, 'member', $4, 'pending', $5, $2)`,
        [groupId, profileId, fy.id, monthlyCommitment, joinedMonth],
      );

      // Notify all active treasurers about the new join request
      const treasurers = await client.query(
        `SELECT profile_id FROM memberships WHERE fiscal_year_id = $1 AND role = 'treasurer' AND status = 'active'`,
        [fy.id],
      );
      for (const t of treasurers.rows) {
        await client.query(
          `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
           VALUES ($1, $2, 'member_joined', 'New member waiting', $3, $4)`,
          [
            groupId,
            t.profile_id,
            `${fullName} asked to join with UGX ${monthlyCommitment.toLocaleString('en-US')} a month.`,
            profileId,
          ],
        );
      }

      return { profileId, groupId } as const;
    });

    if ('error' in created) {
      return NextResponse.json(
        { error: created.error, field: created.field },
        { status: created.status },
      );
    }

    await createSessionCookie(created.profileId, created.groupId);
    return NextResponse.json({ ok: true, status: 'pending' }, { status: 201 });
  } catch (err) {
    console.error('Signup error:', err);
    return NextResponse.json({ error: 'Could not create your account. Try again.' }, { status: 500 });
  }
}
