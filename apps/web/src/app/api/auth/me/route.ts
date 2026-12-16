import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';

export async function GET(request: NextRequest) {
  const yearStr = request.nextUrl.searchParams.get('year');
  const year = yearStr ? Number(yearStr) : null;
  const session = await getAuthSession(Number.isInteger(year) ? year : null);
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  return NextResponse.json({ authenticated: true, session });
}
