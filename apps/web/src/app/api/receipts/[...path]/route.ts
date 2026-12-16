import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { readPrivateReceipt, verifySignedReceiptUrl } from '@/lib/storage';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const session = await getAuthSession();
  if (!session) {
    return NextResponse.json({ error: 'Sign in to view receipts.' }, { status: 401 });
  }

  const { path: segments } = await context.params;
  const relativePath = segments.join('/');
  const uid = request.nextUrl.searchParams.get('uid') ?? '';
  const exp = Number(request.nextUrl.searchParams.get('exp') ?? '0');
  const sig = request.nextUrl.searchParams.get('sig') ?? '';

  if (uid !== session.profileId || !(await verifySignedReceiptUrl(relativePath, uid, exp, sig))) {
    return NextResponse.json({ error: 'Receipt link expired or not allowed.' }, { status: 403 });
  }

  const file = await readPrivateReceipt(relativePath);
  if (!file) {
    return NextResponse.json({ error: 'Receipt file not found.' }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      'Content-Type': file.mimeType,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
