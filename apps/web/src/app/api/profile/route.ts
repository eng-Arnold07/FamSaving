import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession, normalizeUgandaPhone } from '@/lib/auth';
import { withUserDb } from '@/lib/db';

export async function PATCH(request: NextRequest) {
  const session = await getAuthSession();
  if (!session) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const fullName = body.fullName !== undefined ? String(body.fullName).trim() : undefined;
    const email = body.email !== undefined ? String(body.email).trim() || null : undefined;
    const nextOfKinName =
      body.nextOfKinName !== undefined ? String(body.nextOfKinName).trim() || null : undefined;
    const nextOfKinPhoneRaw =
      body.nextOfKinPhone !== undefined ? String(body.nextOfKinPhone).trim() : undefined;
    const monthlyCommitment =
      body.monthlyCommitment !== undefined ? Number(body.monthlyCommitment) : undefined;

    let nextOfKinPhone: string | null | undefined = undefined;
    if (nextOfKinPhoneRaw !== undefined) {
      if (nextOfKinPhoneRaw === '') {
        nextOfKinPhone = null;
      } else {
        const p = normalizeUgandaPhone(nextOfKinPhoneRaw);
        if (!p.ok) return NextResponse.json({ error: p.error, field: 'nextOfKinPhone' }, { status: 400 });
        nextOfKinPhone = p.normalized;
      }
    }

    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: session.isTreasurer },
      async (client) => {
        if (
          fullName !== undefined ||
          email !== undefined ||
          nextOfKinName !== undefined ||
          nextOfKinPhone !== undefined
        ) {
          await client.query(
            `UPDATE profiles
             SET full_name = COALESCE($1, full_name),
                 email = CASE WHEN $2::boolean THEN $3 ELSE email END,
                 next_of_kin_name = CASE WHEN $4::boolean THEN $5 ELSE next_of_kin_name END,
                 next_of_kin_phone = CASE WHEN $6::boolean THEN $7 ELSE next_of_kin_phone END
             WHERE id = $8`,
            [
              fullName && fullName.length >= 2 ? fullName : null,
              email !== undefined,
              email ?? null,
              nextOfKinName !== undefined,
              nextOfKinName ?? null,
              nextOfKinPhone !== undefined,
              nextOfKinPhone ?? null,
              session.profileId,
            ],
          );
        }

        if (monthlyCommitment !== undefined && session.membershipId) {
          const fyRes = await client.query(
            `SELECT share_unit, min_commitment, status FROM fiscal_years WHERE id = $1`,
            [session.fiscalYearId],
          );
          const fy = fyRes.rows[0];
          if (fy.status === 'closed') {
            throw new Error('This year is closed.');
          }
          const shareUnit = Number(fy.share_unit);
          const minCommitment = Number(fy.min_commitment);
          if (
            !Number.isInteger(monthlyCommitment) ||
            monthlyCommitment < minCommitment ||
            monthlyCommitment % shareUnit !== 0
          ) {
            throw new Error(`Commitment must be in steps of UGX ${shareUnit.toLocaleString('en-US')}.`);
          }

          // Check if first saving is already verified — locks commitment for members (PRD M1)
          const savedRes = await client.query(
            `SELECT COALESCE(SUM(amount), 0)::bigint AS total
             FROM ledger_entries
             WHERE fiscal_year_id = $1 AND membership_id = $2 AND type = 'saving'`,
            [session.fiscalYearId, session.membershipId],
          );
          if (Number(savedRes.rows[0].total) > 0 && !session.isTreasurer) {
            throw new Error(
              'Your monthly saving locked after your first verified saving. Ask a treasurer to change it.',
            );
          }

          await client.query(`UPDATE memberships SET monthly_commitment = $1 WHERE id = $2`, [
            monthlyCommitment,
            session.membershipId,
          ]);
        }
      },
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not save profile.' },
      { status: 400 },
    );
  }
}
