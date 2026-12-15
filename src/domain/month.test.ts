import { describe, expect, it } from 'vitest';
import {
  addMonths,
  compareMonths,
  formatSeoulDateTime,
  isPastMonth,
  isValidMonthKey,
  maxMonth,
  monthLabel,
  parseMonthKey,
  seoulMonthKey,
} from './month';

describe('seoulMonthKey (한국 시간 월 경계)', () => {
  it('UTC 2월 28일 15:00은 한국 시간 3월 1일 00:00이다', () => {
    expect(seoulMonthKey(new Date('2026-02-28T14:59:59Z'))).toBe('2026-02');
    expect(seoulMonthKey(new Date('2026-02-28T15:00:00Z'))).toBe('2026-03');
  });

  it('연말 경계를 한국 시간으로 계산한다', () => {
    expect(seoulMonthKey(new Date('2025-12-31T14:59:59Z'))).toBe('2025-12');
    expect(seoulMonthKey(new Date('2025-12-31T15:00:00Z'))).toBe('2026-01');
  });

  it('한국 시간은 UTC보다 9시간 빠르다', () => {
    expect(seoulMonthKey(new Date('2026-06-30T15:30:00Z'))).toBe('2026-07');
    expect(seoulMonthKey(new Date('2026-06-30T14:30:00Z'))).toBe('2026-06');
  });
});

describe('isValidMonthKey', () => {
  it('YYYY-MM 형식만 허용한다', () => {
    expect(isValidMonthKey('2026-01')).toBe(true);
    expect(isValidMonthKey('2026-12')).toBe(true);
    expect(isValidMonthKey('2026-13')).toBe(false);
    expect(isValidMonthKey('2026-00')).toBe(false);
    expect(isValidMonthKey('2026-1')).toBe(false);
    expect(isValidMonthKey('26-01')).toBe(false);
    expect(isValidMonthKey('abcd-ef')).toBe(false);
    expect(isValidMonthKey(202601)).toBe(false);
    expect(isValidMonthKey(null)).toBe(false);
  });
});

describe('addMonths', () => {
  it('연도를 넘어 이동한다', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-08', 5)).toBe('2027-01');
    expect(addMonths('2026-11', 2)).toBe('2027-01');
  });
});

describe('compareMonths / maxMonth', () => {
  it('월 순서를 비교한다', () => {
    expect(compareMonths('2026-01', '2026-02')).toBe(-1);
    expect(compareMonths('2026-03', '2026-03')).toBe(0);
    expect(compareMonths('2026-04', '2026-03')).toBe(1);
  });

  it('가장 최근 월을 찾는다', () => {
    expect(maxMonth(['2026-01', '2025-12', '2026-10'])).toBe('2026-10');
    expect(maxMonth([])).toBeNull();
  });
});

describe('isPastMonth', () => {
  const now = new Date('2026-12-15T03:00:00Z'); // 한국 시간 2026-12-15 12:00

  it('한국 시간 기준으로 과거 월을 판별한다', () => {
    expect(isPastMonth('2026-11', now)).toBe(true);
    expect(isPastMonth('2026-12', now)).toBe(false);
    expect(isPastMonth('2027-01', now)).toBe(false);
  });
});

describe('monthLabel / parseMonthKey / formatSeoulDateTime', () => {
  it('한국어 라벨을 만든다', () => {
    expect(monthLabel('2026-12')).toBe('2026년 12월');
    expect(parseMonthKey('2027-03')).toEqual({ year: 2027, month: 3 });
    expect(() => parseMonthKey('2027-13')).toThrow();
  });

  it('한국 시간 기준 날짜/시각을 표시한다', () => {
    expect(formatSeoulDateTime('2026-01-01T15:30:00Z')).toBe('1월 2일 00:30');
    expect(formatSeoulDateTime('2026-01-01T03:05:00Z')).toBe('1월 1일 12:05');
    expect(formatSeoulDateTime('잘못된 값')).toBe('');
  });
});
