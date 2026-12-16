export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function getMonthName(month: number): string {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('Month must be between 1 and 12');
  }
  return MONTH_NAMES[month - 1];
}

export function getMonthShortName(month: number): string {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('Month must be between 1 and 12');
  }
  return MONTH_SHORT_NAMES[month - 1];
}

export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('Month must be between 1 and 12');
  }
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Returns YYYY-MM-DD for the deadline of a given saving month.
 * deadlineDay === 0 means the last day of that calendar month.
 */
export function getMonthDeadlineDate(year: number, month: number, deadlineDay: number): string {
  const maxDay = daysInMonth(year, month);
  const day = deadlineDay <= 0 ? maxDay : Math.min(deadlineDay, maxDay);
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

export function isPaymentLate(
  paidOnDate: string,
  year: number,
  forMonth: number,
  deadlineDay: number,
): boolean {
  const deadline = getMonthDeadlineDate(year, forMonth, deadlineDay);
  return paidOnDate > deadline;
}

export function formatUgxNumber(amount: number): string {
  const rounded = Math.trunc(amount);
  const negative = rounded < 0;
  const digits = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return negative ? `−${digits}` : digits;
}

export function formatUgx(amount: number): string {
  const rounded = Math.trunc(amount);
  if (rounded < 0) {
    return `−UGX ${formatUgxNumber(Math.abs(rounded))}`;
  }
  return `UGX ${formatUgxNumber(rounded)}`;
}

export function formatOwedUgx(amount: number): string {
  const positive = Math.abs(Math.trunc(amount));
  return `−${formatUgxNumber(positive)} owed`;
}

export function formatShortDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error('Date must be formatted as YYYY-MM-DD');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return `${day} ${getMonthShortName(month)} ${year}`;
}

export function formatDayMonth(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error('Date must be formatted as YYYY-MM-DD');
  }
  const month = Number(match[2]);
  const day = Number(match[3]);
  return `${day} ${getMonthShortName(month)}`;
}
