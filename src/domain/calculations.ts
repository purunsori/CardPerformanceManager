import type { Category, EntryRecord, MonthlyCardRecord } from './types';
import { sumAmounts } from './money';

export interface CardSummary {
  cardId: string;
  name: string;
  rate: number;
  target: number;
  category: Category;
  sortOrder: number;
  /** 해당 월 인정금액 합계 */
  cumulative: number;
  /** max(0, 목표 - 누적) */
  balance: number;
  /** 목표를 넘긴 금액(다른 카드와 상쇄하지 않음) */
  excess: number;
  archived: boolean;
  archivedAt: string | null;
  /** 해당 월 미완료 정기 결제 항목의 예정 금액 합계 */
  scheduledAmount: number;
  completed: boolean;
  /** 0~100, 표시용 */
  progress: number;
  entryCount: number;
}

export interface Totals {
  target: number;
  used: number;
  /** 카드별 잔액의 합계. 초과분 상쇄 없음. */
  balance: number;
  completedCount: number;
  cardCount: number;
  progress: number;
}

export interface MonthSummary {
  cards: CardSummary[];
  overall: Totals;
  required: Totals;
  optional: Totals;
}

export function summarizeCard(
  snapshot: Pick<
    MonthlyCardRecord,
    'cardId' | 'name' | 'rate' | 'target' | 'category' | 'sortOrder' | 'archivedAt'
  >,
  amounts: readonly number[],
  scheduledAmount = 0,
): CardSummary {
  const cumulative = sumAmounts(amounts);
  const excess = Math.max(0, cumulative - snapshot.target);
  const balance = Math.max(0, snapshot.target - cumulative);
  const progress = snapshot.target > 0 ? Math.min(100, (cumulative / snapshot.target) * 100) : 0;

  return {
    cardId: snapshot.cardId,
    name: snapshot.name,
    rate: snapshot.rate,
    target: snapshot.target,
    category: snapshot.category,
    sortOrder: snapshot.sortOrder,
    cumulative,
    balance,
    excess,
    archived: snapshot.archivedAt != null,
    archivedAt: snapshot.archivedAt ?? null,
    scheduledAmount,
    completed: cumulative >= snapshot.target,
    progress,
    entryCount: amounts.length,
  };
}

export function computeTotals(cards: readonly CardSummary[]): Totals {
  const target = sumAmounts(cards.map((card) => card.target));
  const used = sumAmounts(cards.map((card) => card.cumulative));
  const balance = sumAmounts(cards.map((card) => card.balance));
  const progress = target > 0 ? Math.min(100, (used / target) * 100) : 0;

  return {
    target,
    used,
    balance,
    completedCount: cards.filter((card) => card.completed).length,
    cardCount: cards.length,
    progress,
  };
}

export function buildMonthSummary(
  snapshots: readonly MonthlyCardRecord[],
  entries: readonly EntryRecord[],
  scheduledAmountsByCard?: ReadonlyMap<string, number>,
): MonthSummary {
  const amountsByCard = new Map<string, number[]>();
  for (const entry of entries) {
    const list = amountsByCard.get(entry.cardId);
    if (list) list.push(entry.amount);
    else amountsByCard.set(entry.cardId, [entry.amount]);
  }

  const sorted = [...snapshots].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ko'),
  );
  const cards = sorted.map((snapshot) =>
    summarizeCard(
      snapshot,
      amountsByCard.get(snapshot.cardId) ?? [],
      scheduledAmountsByCard?.get(snapshot.cardId) ?? 0,
    ),
  );

  return {
    cards,
    overall: computeTotals(cards),
    required: computeTotals(cards.filter((card) => card.category === 'required')),
    optional: computeTotals(cards.filter((card) => card.category === 'optional')),
  };
}

/** 진행률을 화면 표시용 정수(%)로 변환한다. 목표 미달성은 100%로 올림하지 않는다. */
export function progressPercent(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  if (progress >= 100) return 100;
  return Math.max(0, Math.min(99, Math.round(progress)));
}
