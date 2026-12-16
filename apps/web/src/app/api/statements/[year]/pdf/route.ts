import { NextRequest, NextResponse } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import { adminPool } from '@/lib/db';
import { generateYearEndStatementPdf } from '@/lib/pdf';
import { loadFiscalYearState } from '@/lib/server-data';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ year: string }> },
) {
  const { year: yearStr } = await context.params;
  const year = Number(yearStr);
  if (!Number.isInteger(year)) {
    return NextResponse.json({ error: 'Invalid year.' }, { status: 400 });
  }

  const session = await getAuthSession(year);
  if (!session) {
    return NextResponse.json({ error: 'Sign in to download your statement.' }, { status: 401 });
  }

  const requestedMembershipId = request.nextUrl.searchParams.get('membershipId');
  const targetMembershipId =
    requestedMembershipId && session.isTreasurer ? requestedMembershipId : session.membershipId;

  if (!targetMembershipId) {
    return NextResponse.json({ error: 'No membership found for that year.' }, { status: 404 });
  }

  try {
    const state = await loadFiscalYearState(session.fiscalYearId);
    const memberMeta = state.members.find((m) => m.membershipId === targetMembershipId);
    if (!memberMeta) {
      return NextResponse.json({ error: 'Member not found for that year.' }, { status: 404 });
    }

    // If closed, read the official year_end_results snapshot (per PRD Data Model)
    let savings = 0;
    let principalOwed = 0;
    let interestOwed = 0;
    let feesOwed = 0;
    let shareMonths = 0;
    let poolAShare = 0;
    let poolBShare = 0;
    let payoutExact = 0;
    let payoutRounded = 0;

    if (state.fiscalYear.status === 'closed') {
      const snap = await adminPool.query(
        `SELECT * FROM year_end_results WHERE fiscal_year_id = $1 AND membership_id = $2 LIMIT 1`,
        [session.fiscalYearId, targetMembershipId],
      );
      if (snap.rows.length > 0) {
        const s = snap.rows[0];
        savings = Number(s.savings);
        principalOwed = Number(s.principal_owed);
        interestOwed = Number(s.interest_owed);
        feesOwed = Number(s.fees_owed);
        shareMonths = Number(s.share_months_num) / Number(s.share_months_den || 1);
        poolAShare = Number(s.pool_a_share);
        poolBShare = Number(s.pool_b_share);
        payoutExact = Number(s.payout_exact);
        payoutRounded = Number(s.payout_rounded);
      }
    }

    if (savings === 0 && payoutRounded === 0) {
      const src =
        state.fiscalYear.status === 'closed'
          ? state.closedToday.members.find((m) => m.membershipId === targetMembershipId)
          : state.projectedYearEnd.members.find((m) => m.membershipId === targetMembershipId);
      if (src) {
        savings = src.savingsTotal;
        principalOwed = src.principalOwed;
        interestOwed = src.interestOwed;
        feesOwed = src.feesOwed;
        shareMonths = src.shareMonths;
        poolAShare = src.poolAShareRounded;
        poolBShare = src.poolBShareRounded;
        payoutExact = src.payoutExactWhole;
        payoutRounded = src.payoutRounded;
      }
    }

    const pdfBytes = await generateYearEndStatementPdf({
      groupName: session.groupName,
      year: state.fiscalYear.year,
      status: state.fiscalYear.status,
      memberName: memberMeta.name,
      phone: memberMeta.phone,
      monthlyCommitment: memberMeta.monthlyCommitment,
      savings,
      principalOwed,
      interestOwed,
      feesOwed,
      shareMonths,
      totalShareMonths: state.closedToday.totalShareMonths,
      poolAShare,
      poolBShare,
      payoutExact,
      payoutRounded,
      closedAt: state.fiscalYear.closedAt,
      closedByName: state.fiscalYear.closedByName,
      approvedByName: state.fiscalYear.approvedByName,
    });

    const safeName = memberMeta.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="FamSaving-${state.fiscalYear.year}-${safeName}.pdf"`,
      },
    });
  } catch (err) {
    console.error('Statement PDF error:', err);
    return NextResponse.json({ error: 'Could not generate statement PDF.' }, { status: 500 });
  }
}
