import { NextRequest, NextResponse } from 'next/server';
import { validateAllocationLines, type AllocationLine } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';
import { getAppTodayIso } from '@/lib/kampala';
import { savePrivateReceipt } from '@/lib/storage';

/**
 * Allows the submitting member to edit a pending deposit or fix and resend a rejected deposit.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getAuthSession();
  if (!session) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }
  const { id } = await context.params;

  try {
    const formData = await request.formData();
    const totalAmount = Number(formData.get('totalAmount') ?? 0);
    const paidOn = String(formData.get('paidOn') ?? '').trim();
    const lines = JSON.parse(String(formData.get('lines') ?? '[]')) as AllocationLine[];
    const receiptFile = formData.get('receipt');

    const validation = validateAllocationLines(totalAmount, lines);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error, field: 'lines' }, { status: 400 });
    }
    const todayIso = getAppTodayIso(session.fiscalYear);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > todayIso) {
      return NextResponse.json({ error: 'Pick a valid date paid.', field: 'paidOn' }, { status: 400 });
    }

    let newReceiptPath: string | null = null;
    let newReceiptHash: string | null = null;
    if (receiptFile instanceof File && receiptFile.size > 0) {
      const saved = await savePrivateReceipt(
        Buffer.from(await receiptFile.arrayBuffer()),
        receiptFile.name,
        `${session.fiscalYear}`,
      );
      newReceiptPath = saved.relativePath;
      newReceiptHash = saved.sha256;
    }

    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: session.isTreasurer },
      async (client) => {
        const cur = await client.query(
          `SELECT id, submitted_by, status, receipt_path, receipt_hash FROM deposits WHERE id = $1`,
          [id],
        );
        if (cur.rows.length === 0) throw new Error('Deposit not found.');
        const dep = cur.rows[0];
        if (dep.submitted_by !== session.profileId) {
          throw new Error('Only the person who sent this deposit can edit it.');
        }
        if (dep.status !== 'pending' && dep.status !== 'rejected') {
          throw new Error('Verified deposits cannot be edited.');
        }

        await client.query(
          `UPDATE deposits
           SET total_amount = $1,
               paid_on = $2,
               receipt_path = COALESCE($3, receipt_path),
               receipt_hash = COALESCE($4, receipt_hash),
               status = 'pending',
               reviewed_by = NULL,
               reviewed_at = NULL,
               reject_reason = NULL
           WHERE id = $5`,
          [totalAmount, paidOn, newReceiptPath, newReceiptHash, id],
        );

        await client.query(`DELETE FROM deposit_lines WHERE deposit_id = $1`, [id]);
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
      },
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not update deposit.' },
      { status: 400 },
    );
  }
}
