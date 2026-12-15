import { describe, expect, it } from 'vitest';
import { addMonths, seoulMonthKey } from '../domain/month';
import { archivedCardNotice } from './categoryTheme';

describe('archivedCardNotice', () => {
  const actual = seoulMonthKey();
  const previous = addMonths(actual, -1);
  const next = addMonths(actual, 1);
  const archivedNow = new Date().toISOString();
  const archivedPrevious = `${previous}-15T03:00:00.000Z`;

  it('실제 현재 월에 보관한 카드는 이번 달 집계 포함으로 안내한다', () => {
    expect(archivedCardNotice(actual, archivedNow)).toBe('이번 달 집계 포함 · 다음 달부터 제외');
  });

  it('과거 월을 열람하면 이번 달이 아닌 과거 기록으로 안내한다', () => {
    expect(archivedCardNotice(previous, archivedNow)).toBe('과거 기록 · 해당 월 집계 포함');
    expect(archivedCardNotice(previous, archivedPrevious)).toBe('과거 기록 · 해당 월 집계 포함');
  });

  it('미래 월 고립 내역은 보관됨으로 안내한다', () => {
    expect(archivedCardNotice(next, archivedNow)).toBe('보관됨 · 기존 내역만 표시');
    expect(archivedCardNotice(actual, archivedPrevious)).toBe('보관됨 · 기존 내역만 표시');
  });
});
