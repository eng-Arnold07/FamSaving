import { NextRequest, NextResponse } from 'next/server';
import {
  formatShortDate,
  formatUgxNumber,
  validateAllocationLines,
  type AllocationLine,
} from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { adminPool, withUserDb } from '@/lib/db';
import { getAppTodayIso } from '@/lib/kampala';
import { savePrivateReceipt } from '@/lib/storage';

export async function POST(request: NextRequest) {
  const session = await getAuthSession();
  if (!session) {
    return NextResponse.json({ error: 'Sign in to add a deposit.' }, { status: 401 });
  }
  if (session.membershipStatus !== 'active') {
    return NextResponse.json(
      { error: 'Wait for a treasurer to approve your membership first.' },
      { status: 403 },
    );
  }
  if (session.fiscalYearStatus !== 'open') {
    return NextResponse.json({ error: 'This savings year is no longer open.' }, { status: 400 });
  }

  try {
    const formData = await request.formData();
    const totalAmount = Number(formData.get('totalAmount') ?? 0);
    const paidOn = String(formData.get('paidOn') ?? '').trim();
    const linesRaw = String(formData.get('lines') ?? '[]');
    const forceDuplicate = String(formData.get('forceDuplicate') ?? 'false') === 'true';
    const receiptFile = formData.get('receipt');
    const existingReceiptPath = String(formData.get('existingReceiptPath') ?? '').trim();

    if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) {
      return NextResponse.json(
        { error: 'Enter the amount on the receipt.', field: 'amount' },
        { status: 400 },
      );
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
      return NextResponse.json({ error: 'Pick the date you paid.', field: 'paidOn' }, { status: 400 });
    }
    const todayIso = getAppTodayIso(session.fiscalYear);
    if (paidOn > todayIso) {
      return NextResponse.json(
        { error: 'Payment date cannot be in the future.', field: 'paidOn' },
        { status: 400 },
      );
    }

    let lines: AllocationLine[];
    try {
      lines = JSON.parse(linesRaw) as AllocationLine[];
    } catch {
      return NextResponse.json({ error: 'Check where the money goes.', field: 'lines' }, { status: 400 });
    }

    const validation = validateAllocationLines(totalAmount, lines);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error, field: 'lines' }, { status: 400 });
    }

    let receiptPath = existingReceiptPath;
    let receiptHash: string | null = null;

    if (receiptFile instanceof File && receiptFile.size > 0) {
      const arrayBuffer = await receiptFile.arrayBuffer();
      const saved = await savePrivateReceipt(
        Buffer.from(arrayBuffer),
        receiptFile.name,
        `${session.fiscalYear}`,
      );
      receiptPath = saved.relativePath;
      receiptHash = saved.sha256;
    } else if (!receiptPath) {
      return NextResponse.json(
        { error: 'Add a photo of your receipt.', field: 'receipt' },
        { status: 400 },
      );
    }

    // Duplicate guard: check same amount + date OR same receipt hash for this submitter
    if (!forceDuplicate) {
      const dupRes = await withUserDb(
        { profileId: session.profileId, groupId: session.groupId, isTreasurer: session.isTreasurer },
        async (client) => {
          return client.query(
            `SELECT id, total_amount, paid_on::text AS paid_on
             FROM deposits
             WHERE fiscal_year_id = $1
               AND submitted_by = $2
               AND status IN ('pending', 'verified')
               AND (
                 (total_amount = $3 AND paid_on = $4)
                 OR ($5::text IS NOT NULL AND receipt_hash = $5)
               )
             LIMIT 1`,
            [session.fiscalYearId, session.profileId, totalAmount, paidOn, receiptHash],
          );
        },
      );
      if (dupRes.rows.length > 0) {
        const d = dupRes.rows[0];
        return NextResponse.json(
          {
            warning: true,
            code: 'POSSIBLE_DUPLICATE',
            error: `You sent ${formatUgxNumber(Number(d.total_amount))} on ${formatShortDate(String(d.paid_on).slice(0, 10))} already. Send this one too?`,
          },
          { status: 409 },
        );
      }
    }

    const depositId = await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: session.isTreasurer },
      async (client) => {
        const depRes = await client.query(
          `INSERT INTO deposits (
            group_id, fiscal_year_id, submitted_by, total_amount, paid_on,
            receipt_path, receipt_hash, status, created_by
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $3) RETURNING id`,
          [
            session.groupId,
            session.fiscalYearId,
            session.profileId,
            totalAmount,
            paidOn,
            receiptPath,
            receiptHash,
          ],
        );
        const id: string = depRes.rows[0].id;

        for (const line of lines) {
          await client.query(
            `INSERT INTO deposit_lines (
              group_id, deposit_id, beneficiary_membership_id, type, amount, for_month, loan_id, note, created_by
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              session.groupId,
              id,
              line.beneficiaryMembershipId || session.membershipId,
              line.type,
              line.amount,
              line.forMonth ?? null,
              line.loanId ?? null,
              line.note ?? null,
              session.profileId,
            ],
          );
        }

        return id;
      },
    );

    // Notify treasurers (excluding submitter) in background
    const treasurers = await adminPool.query(
      `SELECT profile_id FROM memberships WHERE fiscal_year_id = $1 AND role = 'treasurer' AND status = 'active' AND profile_id <> $2`,
      [session.fiscalYearId, session.profileId],
    );
    for (const t of treasurers.rows) {
      await adminPool.query(
        `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
         VALUES ($1, $2, 'deposit_submitted', 'Deposit waiting for check', $3, $4)`,
        [
          session.groupId,
          t.profile_id,
          `${session.fullName} sent a receipt of UGX ${formatUgxNumber(totalAmount)}.`,
          session.profileId,
        ],
      );
    }

    return NextResponse.json({ ok: true, id: depositId }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not save deposit.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
