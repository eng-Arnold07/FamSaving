import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { generateGroupOverviewCsv } from '@/lib/excel';

export async function GET(request: NextRequest) {
  const yearParam = request.nextUrl.searchParams.get('year');
  const requestedYear = yearParam ? Number(yearParam) : null;
  const session = await getAuthSession(Number.isInteger(requestedYear) ? requestedYear : null);
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  const csv = await generateGroupOverviewCsv(session.fiscalYearId);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="FamSaving-${session.fiscalYear}-Summary.csv"`,
    },
  });
}
