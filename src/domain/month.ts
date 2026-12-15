export const SEOUL_TIME_ZONE = 'Asia/Seoul';

const MONTH_KEY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MIN_YEAR = 1970;
const MAX_YEAR = 2999;

export function isValidMonthKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = MONTH_KEY_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

export function parseMonthKey(key: string): { year: number; month: number } {
  const match = MONTH_KEY_PATTERN.exec(key);
  if (!match) throw new Error(`잘못된 월 형식입니다: ${key}`);
  const year = Number(match[1]);
  if (year < MIN_YEAR || year > MAX_YEAR) throw new Error(`지원하지 않는 연도입니다: ${key}`);
  return { year, month: Number(match[2]) };
}

function seoulParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: SEOUL_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const result: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') result[part.type] = part.value;
  }
  return result;
}

/** 한국 시간(Asia/Seoul) 기준 YYYY-MM */
export function seoulMonthKey(date: Date = new Date()): string {
  const parts = seoulParts(date);
  const month = parts.month === '24' ? '12' : parts.month;
  return `${parts.year}-${month}`;
}

/** 한국 시간 기준 날짜/시각 표시: '12월 15일 14:03' */
export function formatSeoulDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = seoulParts(date);
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${Number(parts.month)}월 ${Number(parts.day)}일 ${hour}:${parts.minute}`;
}

export function monthLabel(key: string): string {
  const { year, month } = parseMonthKey(key);
  return `${year}년 ${month}월`;
}

export function shortMonthLabel(key: string): string {
  const { year, month } = parseMonthKey(key);
  return `${String(year).slice(2)}년 ${month}월`;
}

/** YYYY-MM 문자열은 사전순 비교가 곧 시간순 비교다. */
export function compareMonths(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function addMonths(key: string, delta: number): string {
  const { year, month } = parseMonthKey(key);
  if (!Number.isInteger(delta)) throw new Error('월 이동 값은 정수여야 합니다.');
  const zeroBased = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(zeroBased / 12);
  const nextMonth = (zeroBased % 12) + 1;
  if (nextYear < MIN_YEAR || nextYear > MAX_YEAR) {
    throw new Error('지원하지 않는 연도입니다.');
  }
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
}

export function isPastMonth(month: string, now: Date = new Date()): boolean {
  return compareMonths(month, seoulMonthKey(now)) < 0;
}

export function maxMonth(months: readonly string[]): string | null {
  let max: string | null = null;
  for (const month of months) {
    if (!isValidMonthKey(month)) continue;
    if (max === null || compareMonths(month, max) > 0) max = month;
  }
  return max;
}
