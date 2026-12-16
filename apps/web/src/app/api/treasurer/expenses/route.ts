import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { withUserDb } from '@/lib/db';
import { savePrivateReceipt } from '@/lib/storage';

export async function POST(request: NextRequest) {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }
  if (session.fiscalYearStatus === 'closed') {
    return NextResponse.json({ error: 'This year is closed.' }, { status: 400 });
  }

  try {
    const contentType = request.headers.get('content-type') ?? '';
    let amount = 0;
    let category = 'withdraw_fee';
    let spentOn = '';
    let note: string | null = null;
    let receiptPath: string | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      amount = Number(formData.get('amount') ?? 0);
      category = String(formData.get('category') ?? 'withdraw_fee');
      spentOn = String(formData.get('spentOn') ?? '').trim();
      note = String(formData.get('note') ?? '').trim() || null;
      const file = formData.get('receipt');
      if (file instanceof File && file.size > 0) {
        const saved = await savePrivateReceipt(
          Buffer.from(await file.arrayBuffer()),
          file.name,
          `${session.fiscalYear}/expenses`,
        );
        receiptPath = saved.relativePath;
      }
    } else {
      const body = await request.json();
      amount = Number(body.amount ?? 0);
      category = String(body.category ?? 'withdraw_fee');
      spentOn = String(body.spentOn ?? '').trim();
      note = String(body.note ?? '').trim() || null;
    }

    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Enter the expense amount.' }, { status: 400 });
    }
    if (!['withdraw_fee', 'transport', 'other'].includes(category)) {
      return NextResponse.json({ error: 'Pick an expense type.' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) {
      return NextResponse.json({ error: 'Pick the expense date.' }, { status: 400 });
    }

    const effectiveMonth = Number(spentOn.slice(5, 7));

    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const res = await client.query(
          `INSERT INTO expenses (
            group_id, fiscal_year_id, spent_on, category, amount, note, receipt_path, created_by
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [
            session.groupId,
            session.fiscalYearId,
            spentOn,
            category,
            amount,
            note,
            receiptPath,
            session.profileId,
          ],
        );
        const expId = res.rows[0].id as string;

        await client.query(
          `INSERT INTO ledger_entries (
            group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
          ) VALUES ($1, $2, NULL, 'group_expense', $3, $4, 'expense', $5, $6)`,
          [session.groupId, session.fiscalYearId, amount, effectiveMonth, expId, session.profileId],
        );
      },
    );

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not save expense.' },
      { status: 400 },
    );
  }
}
