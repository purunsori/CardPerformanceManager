import { describe, expect, it } from 'vitest';
import type { EntryRecord, MonthlyCardRecord } from './types';
import { buildMonthSummary, computeTotals, progressPercent, summarizeCard } from './calculations';
import { AppError } from './errors';

function snapshot(overrides: Partial<MonthlyCardRecord> & Pick<MonthlyCardRecord, 'cardId' | 'target'>): MonthlyCardRecord {
  return {
    month: '2026-12',
    name: overrides.cardId,
    rate: 10,
    category: 'required',
    sortOrder: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function entry(cardId: string, amount: number, id = `${cardId}-${amount}`): EntryRecord {
  return {
    id,
    month: '2026-12',
    cardId,
    amount,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
}

describe('summarizeCard', () => {
  it('목표 미만이면 잔액이 남고 미완료다', () => {
    const result = summarizeCard(snapshot({ cardId: 'a', target: 100_000 }), [40_000, 20_000]);
    expect(result.cumulative).toBe(60_000);
    expect(result.balance).toBe(40_000);
    expect(result.excess).toBe(0);
    expect(result.completed).toBe(false);
    expect(result.progress).toBeCloseTo(60);
    expect(result.entryCount).toBe(2);
  });

  it('목표와 동일하면 잔액 0, 완료, 진행률 100%다', () => {
    const result = summarizeCard(snapshot({ cardId: 'a', target: 100_000 }), [100_000]);
    expect(result.cumulative).toBe(100_000);
    expect(result.balance).toBe(0);
    expect(result.completed).toBe(true);
    expect(result.progress).toBe(100);
  });

  it('목표를 초과하면 잔액 0, 완료, 초과액을 계산하되 진행률은 100%로 제한한다', () => {
    const result = summarizeCard(snapshot({ cardId: 'a', target: 100_000 }), [80_000, 50_000]);
    expect(result.cumulative).toBe(130_000);
    expect(result.balance).toBe(0);
    expect(result.excess).toBe(30_000);
    expect(result.completed).toBe(true);
    expect(result.progress).toBe(100);
  });

  it('내역이 없으면 누적 0, 잔액은 목표와 같다', () => {
    const result = summarizeCard(snapshot({ cardId: 'a', target: 50_000 }), []);
    expect(result.cumulative).toBe(0);
    expect(result.balance).toBe(50_000);
    expect(result.completed).toBe(false);
    expect(result.progress).toBe(0);
  });

  it('합계가 안전 정수 범위를 넘으면 오류를 던진다', () => {
    expect(() =>
      summarizeCard(snapshot({ cardId: 'a', target: 50_000 }), [Number.MAX_SAFE_INTEGER, 1]),
    ).toThrow(AppError);
  });
});

describe('buildMonthSummary', () => {
  it('카드별 잔액 합계는 초과분을 상쇄하지 않는다', () => {
    const snapshots = [
      snapshot({ cardId: 'over', target: 10_000, sortOrder: 0 }),
      snapshot({ cardId: 'under', target: 10_000, sortOrder: 1 }),
    ];
    const entries = [entry('over', 30_000), entry('under', 5_000)];
    const summary = buildMonthSummary(snapshots, entries);

    const over = summary.cards.find((card) => card.cardId === 'over');
    const under = summary.cards.find((card) => card.cardId === 'under');
    expect(over?.balance).toBe(0);
    expect(under?.balance).toBe(5_000);

    expect(summary.overall.target).toBe(20_000);
    expect(summary.overall.used).toBe(35_000);
    expect(summary.overall.balance).toBe(5_000);
    expect(summary.overall.completedCount).toBe(1);
    expect(summary.overall.cardCount).toBe(2);
    expect(summary.overall.progress).toBe(100);
  });

  it('필수/선택 분류별 목표/누적/잔액/완료 수를 집계한다', () => {
    const snapshots = [
      snapshot({ cardId: 'r1', target: 100_000, category: 'required', sortOrder: 0 }),
      snapshot({ cardId: 'r2', target: 200_000, category: 'required', sortOrder: 1 }),
      snapshot({ cardId: 'o1', target: 50_000, category: 'optional', sortOrder: 2 }),
    ];
    const entries = [entry('r1', 120_000), entry('r2', 50_000), entry('o1', 50_000)];
    const summary = buildMonthSummary(snapshots, entries);

    expect(summary.required).toMatchObject({
      target: 300_000,
      used: 170_000,
      balance: 150_000,
      completedCount: 1,
      cardCount: 2,
    });
    expect(summary.optional).toMatchObject({
      target: 50_000,
      used: 50_000,
      balance: 0,
      completedCount: 1,
      cardCount: 1,
    });
    expect(summary.overall).toMatchObject({
      target: 350_000,
      used: 220_000,
      balance: 150_000,
      completedCount: 2,
      cardCount: 3,
    });
  });

  it('카드 표시 순서(sortOrder)대로 정렬한다', () => {
    const snapshots = [
      snapshot({ cardId: 'second', target: 1_000, sortOrder: 2 }),
      snapshot({ cardId: 'first', target: 1_000, sortOrder: 0 }),
      snapshot({ cardId: 'third', target: 1_000, sortOrder: 1 }),
    ];
    const summary = buildMonthSummary(snapshots, []);
    expect(summary.cards.map((card) => card.cardId)).toEqual(['first', 'third', 'second']);
  });

  it('월 스냅샷이 없는 카드의 내역은 집계에서 제외한다(삭제된 카드)', () => {
    const snapshots = [snapshot({ cardId: 'active', target: 10_000 })];
    const entries = [entry('active', 5_000), entry('archived', 9_000)];
    const summary = buildMonthSummary(snapshots, entries);

    expect(summary.cards).toHaveLength(1);
    expect(summary.overall.used).toBe(5_000);
    expect(summary.overall.balance).toBe(5_000);
  });

  it('카드가 없으면 모든 집계가 0이다', () => {
    const summary = buildMonthSummary([], []);
    expect(summary.overall).toEqual({
      target: 0,
      used: 0,
      balance: 0,
      completedCount: 0,
      cardCount: 0,
      progress: 0,
    });
  });
});

describe('buildMonthSummary scheduledAmount', () => {
  it('카드별 미완료 예정 금액 합계를 반영하고 없으면 0이다', () => {
    const summary = buildMonthSummary(
      [snapshot({ cardId: 'a', target: 100_000 }), snapshot({ cardId: 'b', target: 100_000 })],
      [],
      new Map([['a', 80_000]]),
    );
    expect(summary.cards[0]).toMatchObject({ scheduledAmount: 80_000 });
    expect(summary.cards[1]).toMatchObject({ scheduledAmount: 0 });
    expect(buildMonthSummary([snapshot({ cardId: 'a', target: 100_000 })], []).cards[0])
      .toMatchObject({ scheduledAmount: 0 });
  });
});

describe('computeTotals / progressPercent', () => {
  it('전체 진행률은 목표 대비 사용 금액으로 계산하고 100%로 제한한다', () => {
    const cards = [
      summarizeCard(snapshot({ cardId: 'a', target: 10_000 }), [15_000]),
      summarizeCard(snapshot({ cardId: 'b', target: 10_000 }), [5_000]),
    ];
    const totals = computeTotals(cards);
    expect(totals.used).toBe(20_000);
    expect(totals.target).toBe(20_000);
    expect(totals.progress).toBe(100);
  });

  it('표시용 퍼센트를 반올림하고 목표 미달성은 99%로 제한한다', () => {
    expect(progressPercent(66.6)).toBe(67);
    expect(progressPercent(99.5)).toBe(99);
    expect(progressPercent(99.99)).toBe(99);
    expect(progressPercent(100)).toBe(100);
    expect(progressPercent(150)).toBe(100);
    expect(progressPercent(-5)).toBe(0);
    expect(progressPercent(Number.NaN)).toBe(0);
    expect(summarizeCard(snapshot({ cardId: 'a', target: 100_000 }), [99_999]).completed).toBe(false);
    expect(progressPercent(summarizeCard(snapshot({ cardId: 'a', target: 100_000 }), [99_999]).progress)).toBe(99);
  });
});
