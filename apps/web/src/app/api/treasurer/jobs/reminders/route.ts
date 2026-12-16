import { NextResponse } from 'next/server';
import { formatShortDate, formatUgx, getMonthDeadlineDate, getMonthName } from '@famsaving/engine';
import { getAuthSession } from '@/lib/auth';
import { adminPool } from '@/lib/db';
import { daysBetweenIso } from '@/lib/kampala';
import { loadFiscalYearState } from '@/lib/server-data';

/**
 * Runs saving due (3 days before deadline) and late saving reminders.
 */
export async function POST() {
  const session = await getAuthSession();
  if (!session || !session.isTreasurer) {
    return NextResponse.json({ error: 'Treasurer access required.' }, { status: 403 });
  }

  try {
    const state = await loadFiscalYearState(session.fiscalYearId);
    if (state.fiscalYear.status === 'closed') {
      return NextResponse.json({ ok: true, sent: 0 });
    }

    const month = state.currentMonth;
    if (month > state.fiscalYear.settings.savingMonths) {
      return NextResponse.json({ ok: true, sent: 0 });
    }

    const deadline = getMonthDeadlineDate(
      state.fiscalYear.year,
      month,
      state.fiscalYear.settings.deadlineDay,
    );
    const daysLeft = daysBetweenIso(state.todayIso, deadline);
    let sent = 0;

    for (const member of state.members) {
      if (member.status !== 'active') continue;
      const summary = state.closedToday.members.find((m) => m.membershipId === member.membershipId);
      const savedThisMonth = summary?.savingsByMonth[month] ?? 0;
      if (savedThisMonth >= member.monthlyCommitment) continue;

      const title =
        daysLeft < 0
          ? `${getMonthName(month)}'s saving is late`
          : `${getMonthName(month)}'s saving is due soon`;
      const body =
        daysLeft < 0
          ? `${getMonthName(month)}'s saving is late. A late fee of ${formatUgx(
              Math.round((member.monthlyCommitment / state.fiscalYear.settings.shareUnit) * state.fiscalYear.settings.lateFeePerShare),
            )} will be added when paid.`
          : `Your ${formatUgx(member.monthlyCommitment)} saving for ${getMonthName(month)} is due by ${formatShortDate(deadline)}.`;

      await adminPool.query(
        `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          session.groupId,
          member.profileId,
          daysLeft < 0 ? 'saving_late' : 'saving_due',
          title,
          body,
          session.profileId,
        ],
      );
      sent++;
    }

    return NextResponse.json({ ok: true, sent });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not send reminders.' },
      { status: 400 },
    );
  }
}
