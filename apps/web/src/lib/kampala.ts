/**
 * Africa/Kampala date utilities.
 * During live 2027+ operation this returns the real Africa/Kampala calendar date.
 * While previewing the 2027 open fiscal year prior to Jan 2027, defaults to 2027-03-28
 * (3 days before the 31 Mar 2027 deadline) unless FAMSAVING_TODAY is set.
 */
export function getKampalaWallTodayIso(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Kampala',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

export function getAppTodayIso(fiscalYear?: number): string {
  if (process.env.FAMSAVING_TODAY) {
    return process.env.FAMSAVING_TODAY;
  }
  const wall = getKampalaWallTodayIso();
  const wallYear = Number(wall.slice(0, 4));
  if (fiscalYear && wallYear < fiscalYear) {
    return `${fiscalYear}-03-28`;
  }
  return wall;
}

export function getEffectiveCurrentMonth(fiscalYear: number, status: string): number {
  if (status === 'closed') {
    return 12;
  }
  const today = getAppTodayIso(fiscalYear);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (year > fiscalYear) return 12;
  if (year < fiscalYear) return 1;
  return Math.max(1, Math.min(12, month));
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}
