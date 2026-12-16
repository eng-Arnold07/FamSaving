import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { adminPool, withUserDb } from '@/lib/db';
import { getMemberBorrowingInfo, loadFiscalYearState } from '@/lib/server-data';
import { createSignedReceiptUrl } from '@/lib/storage';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const yearParam = request.nextUrl.searchParams.get('year');
  const requestedYear = yearParam ? Number(yearParam) : null;
  const session = await getAuthSession(Number.isInteger(requestedYear) ? requestedYear : null);
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }
  const { id: membershipId } = await context.params;

  try {
    // Resolve fiscal year for this membership directly so cross-year links work seamlessly
    const memFy = await adminPool.query(`SELECT fiscal_year_id FROM memberships WHERE id = $1`, [membershipId]);
    if (memFy.rows.length === 0) {
      return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
    }
    const fyId = memFy.rows[0].fiscal_year_id as string;
    const state = await loadFiscalYearState(fyId);

    const memberMeta = state.members.find((m) => m.membershipId === membershipId);
    const closed = state.closedToday.members.find((m) => m.membershipId === membershipId);
    const projected = state.projectedYearEnd.members.find((m) => m.membershipId === membershipId);
    if (!memberMeta || !closed || !projected) {
      return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
    }

    const details = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const [ledgerRes, depositsRes] = await Promise.all([
          client.query(
            `SELECT le.id, le.type, le.amount, le.effective_month, le.source_type,
                    le.reverses_entry_id, le.reason, le.created_at, p.full_name AS actor_name
             FROM ledger_entries le
             LEFT JOIN profiles p ON p.id = le.created_by
             WHERE le.fiscal_year_id = $1 AND le.membership_id = $2
             ORDER BY le.created_at DESC`,
            [fyId, membershipId],
          ),
          client.query(
            `SELECT DISTINCT d.id, d.total_amount, d.paid_on::text AS paid_on, d.status,
                    d.receipt_path, d.reject_reason, p.full_name AS submitted_by_name
             FROM deposits d
             JOIN profiles p ON p.id = d.submitted_by
             LEFT JOIN deposit_lines dl ON dl.deposit_id = d.id
             WHERE d.fiscal_year_id = $1
               AND (d.submitted_by = $2 OR dl.beneficiary_membership_id = $3)
             ORDER BY d.paid_on DESC`,
            [fyId, memberMeta.profileId, membershipId],
          ),
        ]);
        return { ledger: ledgerRes.rows, deposits: depositsRes.rows };
      },
    );

    const reversedIds = new Set(
      details.ledger.map((e) => e.reverses_entry_id).filter(Boolean) as string[],
    );

    return NextResponse.json({
      session,
      fiscalYear: state.fiscalYear,
      member: {
        ...memberMeta,
        closedToday: closed,
        projected,
        borrowing: getMemberBorrowingInfo(state, membershipId),
      },
      loans: state.loans
        .filter((l) => l.membershipId === membershipId)
        .map((l) => ({
          ...l,
          disbursementReceiptUrl: l.disbursementReceiptPath
            ? createSignedReceiptUrl(l.disbursementReceiptPath, session.profileId)
            : null,
        })),
      deposits: details.deposits.map((d) => ({
        id: d.id,
        totalAmount: Number(d.total_amount),
        paidOn: String(d.paid_on).slice(0, 10),
        status: d.status,
        rejectReason: d.reject_reason,
        submittedByName: d.submitted_by_name,
        receiptUrl: createSignedReceiptUrl(d.receipt_path, session.profileId),
      })),
      ledgerEntries: details.ledger.map((e) => ({
        id: e.id as string,
        type: e.type as string,
        amount: Number(e.amount),
        effectiveMonth: Number(e.effective_month),
        sourceType: e.source_type as string,
        reversesEntryId: (e.reverses_entry_id as string | null) ?? null,
        isReversed: reversedIds.has(e.id),
        reason: (e.reason as string | null) ?? null,
        actorName: (e.actor_name as string | null) ?? 'System',
        createdAt: new Date(e.created_at).toISOString(),
      })),
    });
  } catch (err) {
    console.error('Member detail error:', err);
    return NextResponse.json({ error: 'Could not load member details.' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }
  const { id: membershipId } = await context.params;
  const body = await request.json().catch(() => ({}));

  try {
    const out = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const cur = await client.query(
          `SELECT m.*, fy.share_unit, fy.min_commitment, fy.status AS fy_status
           FROM memberships m
           JOIN fiscal_years fy ON fy.id = m.fiscal_year_id
           WHERE m.id = $1 FOR UPDATE`,
          [membershipId],
        );
        if (cur.rows.length === 0) throw new Error('Member not found.');
        const row = cur.rows[0];
        if (row.fy_status === 'closed') throw new Error('This year is closed.');

        let notifyTitle: string | null = null;
        let notifyBody: string | null = null;

        if (body.monthlyCommitment !== undefined) {
          const amt = Number(body.monthlyCommitment);
          const shareUnit = Number(row.share_unit);
          const minCommit = Number(row.min_commitment);
          if (!Number.isInteger(amt) || amt < minCommit || amt % shareUnit !== 0) {
            throw new Error(`Commitment must be in steps of UGX ${shareUnit.toLocaleString('en-US')}.`);
          }
          await client.query(`UPDATE memberships SET monthly_commitment = $1 WHERE id = $2`, [amt, membershipId]);
        }

        if (body.status === 'active' && row.status === 'pending') {
          await client.query(`UPDATE memberships SET status = 'active' WHERE id = $1`, [membershipId]);
          notifyTitle = 'Welcome to FamSaving';
          notifyBody = 'Your membership is approved. You can now add deposits.';
        } else if (body.status === 'left' && row.status === 'active') {
          const leftMonth = Number(body.leftMonth ?? 3);
          await client.query(`UPDATE memberships SET status = 'left', left_month = $1 WHERE id = $2`, [
            leftMonth,
            membershipId,
          ]);
        }

        return { profileId: row.profile_id as string, notifyTitle, notifyBody };
      },
    );

    if (out.notifyTitle && out.notifyBody) {
      await adminPool.query(
        `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
         VALUES ($1, $2, 'member_approved', $3, $4, $5)`,
        [session.groupId, out.profileId, out.notifyTitle, out.notifyBody, session.profileId],
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not update member.' },
      { status: 400 },
    );
  }
}
