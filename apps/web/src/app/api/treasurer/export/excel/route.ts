import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { generateFullYearExcel } from '@/lib/excel';

export async function GET(request: NextRequest) {
  const yearParam = request.nextUrl.searchParams.get('year');
  const requestedYear = yearParam ? Number(yearParam) : null;
  const session = await getAuthSession(Number.isInteger(requestedYear) ? requestedYear : null);
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  const buffer = await generateFullYearExcel(session.fiscalYearId);
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="FamSaving-${session.fiscalYear}-Export.xlsx"`,
    },
  });
}
