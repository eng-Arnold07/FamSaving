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
    let interestAmount = 0;
    let closingBalance: number | null = null;
    let periodEnd = '';
    let statementPath: string | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      interestAmount = Number(formData.get('interestAmount') ?? 0);
      const cbRaw = formData.get('closingBalance');
      closingBalance = cbRaw !== null && String(cbRaw).trim() !== '' ? Number(cbRaw) : null;
      periodEnd = String(formData.get('periodEnd') ?? '').trim();
      const file = formData.get('statement');
      if (file instanceof File && file.size > 0) {
        const saved = await savePrivateReceipt(
          Buffer.from(await file.arrayBuffer()),
          file.name,
          `${session.fiscalYear}/unit-trust`,
        );
        statementPath = saved.relativePath;
      }
    } else {
      const body = await request.json();
      interestAmount = Number(body.interestAmount ?? 0);
      closingBalance =
        body.closingBalance !== undefined && body.closingBalance !== null && body.closingBalance !== ''
          ? Number(body.closingBalance)
          : null;
      periodEnd = String(body.periodEnd ?? '').trim();
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
      return NextResponse.json({ error: 'Pick the statement date.' }, { status: 400 });
    }
    if (!Number.isSafeInteger(interestAmount) || interestAmount < 0) {
      return NextResponse.json({ error: 'Enter a whole UGX interest amount.' }, { status: 400 });
    }
    if (closingBalance !== null && (!Number.isSafeInteger(closingBalance) || closingBalance < 0)) {
      return NextResponse.json({ error: 'Enter a whole UGX balance.' }, { status: 400 });
    }
    if (interestAmount === 0 && closingBalance === null) {
      return NextResponse.json({ error: 'Enter unit trust interest or a statement balance.' }, { status: 400 });
    }

    const effectiveMonth = Number(periodEnd.slice(5, 7));

    await withUserDb(
      { profileId: session.profileId, groupId: session.groupId, isTreasurer: true },
      async (client) => {
        const res = await client.query(
          `INSERT INTO unit_trust_statements (
            group_id, fiscal_year_id, period_end, interest_amount, closing_balance, statement_path, created_by
          ) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [
            session.groupId,
            session.fiscalYearId,
            periodEnd,
            interestAmount,
            closingBalance,
            statementPath,
            session.profileId,
          ],
        );
        const stmtId = res.rows[0].id as string;

        if (interestAmount > 0) {
          await client.query(
            `INSERT INTO ledger_entries (
              group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by
            ) VALUES ($1, $2, NULL, 'unit_trust_interest', $3, $4, 'unit_trust', $5, $6)`,
            [session.groupId, session.fiscalYearId, interestAmount, effectiveMonth, stmtId, session.profileId],
          );
        }
      },
    );

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not save statement.' },
      { status: 400 },
    );
  }
}
