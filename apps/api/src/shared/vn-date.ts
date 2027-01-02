/**
 * Vietnam Enterprise Timezone (`Asia/Ho_Chi_Minh`, UTC+7) date helpers.
 * Prevents off-by-one-day bugs between 00:00 and 06:59 Vietnam time caused by UTC `toISOString()`.
 */
export function getVnDateParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  isoDate: string;
  yearMonth: string;
} {
  const isoDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  const [year, month, day] = isoDate.split('-').map(Number);
  return {
    year,
    month,
    day,
    isoDate,
    yearMonth: isoDate.slice(0, 7),
  };
}

export function getVnTodayIso(date: Date = new Date()): string {
  return getVnDateParts(date).isoDate;
}

export function getVnYearMonth(date: Date = new Date()): string {
  return getVnDateParts(date).yearMonth;
}
