import { AppError } from '../domain/errors';
import {
  addMonths,
  compareMonths,
  isValidMonthKey,
  maxMonth,
  seoulMonthKey,
} from '../domain/month';
import type { MonthRecord, MonthlyCardRecord } from '../domain/types';
import { db, type AppDatabase } from './db';
import { readActiveMonth, writeActiveMonth } from './metaRepo';

export interface MonthOptions {
  now?: Date;
  source?: 'auto' | 'manual';
}

export interface EnsureMonthResult {
  month: string;
  created: boolean;
}

/**
 * 월 기록을 멱등적으로 생성한다.
 * 이미 존재하는 월은 절대 덮어쓰지 않고 그대로 둔다.
 */
export async function ensureMonth(
  month: string,
  options: MonthOptions = {},
  database: AppDatabase = db,
): Promise<EnsureMonthResult> {
  if (!isValidMonthKey(month)) {
    throw new AppError('INVALID_MONTH', '월 형식이 올바르지 않습니다.');
  }
  const nowIso = (options.now ?? new Date()).toISOString();
  const source = options.source ?? 'auto';

  return database.transaction(
    'rw',
    [database.months, database.monthlyCards, database.cards],
    async () => {
      const existing = await database.months.get(month);
      if (existing) return { month, created: false };

      await database.months.add({ month, createdAt: nowIso, source });
      const cards = await database.cards.toArray();
      const activeCards = cards
        .filter((card) => card.archivedAt === null)
        .sort(
          (a, b) =>
            a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
        );

      if (activeCards.length > 0) {
        const existingSnapshots = await database.monthlyCards
          .where('month')
          .equals(month)
          .toArray();
        const existingCardIds = new Set(existingSnapshots.map((snapshot) => snapshot.cardId));
        const maxOrder = existingSnapshots.reduce(
          (max, snapshot) => Math.max(max, snapshot.sortOrder),
          -1,
        );
        const snapshots: MonthlyCardRecord[] = activeCards
          .filter((card) => !existingCardIds.has(card.id))
          .map((card, index) => ({
            month,
            cardId: card.id,
            name: card.name,
            rate: card.rate,
            target: card.target,
            category: card.category,
            sortOrder: maxOrder + 1 + index,
            createdAt: nowIso,
            updatedAt: nowIso,
          }));
        if (snapshots.length > 0) {
          await database.monthlyCards.bulkAdd(snapshots);
        }
      }

      return { month, created: true };
    },
  );
}

/**
 * 한국 시간 기준 현재 월을 확정한다.
 * - 활성 월이 없으면 현재 월 생성
 * - 활성 월이 실제 현재 월보다 과거면 새 달로 자동 전환 (기존 월 기록 보존)
 * - 미래 월을 수동 생성한 상태라면 그대로 유지
 */
export async function syncActiveMonth(
  options: { now?: Date } = {},
  database: AppDatabase = db,
): Promise<string> {
  const now = options.now ?? new Date();
  const current = seoulMonthKey(now);
  const stored = await readActiveMonth(database);

  if (!stored) {
    await ensureMonth(current, { source: 'auto', now }, database);
    await writeActiveMonth(current, database);
    return current;
  }

  if (compareMonths(stored, current) < 0) {
    await ensureMonth(current, { source: 'auto', now }, database);
    await writeActiveMonth(current, database);
    return current;
  }

  await ensureMonth(stored, { source: 'auto', now }, database);
  return stored;
}

/** 사용자가 확인 후 수동으로 새 달을 시작한다. 다음 달을 생성하고 활성 월로 전환. */
export async function startNextMonth(
  options: MonthOptions = {},
  database: AppDatabase = db,
): Promise<string> {
  const now = options.now ?? new Date();
  const active = (await readActiveMonth(database)) ?? seoulMonthKey(now);
  const next = addMonths(active, 1);
  await ensureMonth(next, { source: 'manual', now }, database);
  await writeActiveMonth(next, database);
  return next;
}

/**
 * 실수로 시작한 새 달 생성을 취소하고 직전 월로 돌아간다.
 * - 직접 시작한(manual) 가장 최근 월만 취소할 수 있다.
 * - 사용 내역이 있는 달은 데이터 보호를 위해 취소하지 않는다.
 * - 해당 월의 카드 스냅샷과 월 기록만 삭제하며 다른 월은 건드리지 않는다.
 */
export async function cancelActiveMonth(database: AppDatabase = db): Promise<string> {
  return database.transaction(
    'rw',
    [
      database.months,
      database.monthlyCards,
      database.entries,
      database.recurringCompletions,
      database.meta,
    ],
    async () => {
      const active = await readActiveMonth(database);
      if (!active) {
        throw new AppError('NO_ACTIVE_MONTH', '취소할 활성 월이 없습니다.');
      }

      const record = await database.months.get(active);
      if (!record) {
        throw new AppError('MONTH_NOT_FOUND', '활성 월 기록을 찾을 수 없습니다.');
      }
      if (record.source !== 'manual') {
        throw new AppError('NOT_CANCELABLE_MONTH', '직접 시작한 달만 취소할 수 있습니다.');
      }

      const allMonths = await database.months.toArray();
      const latest = maxMonth(allMonths.map((month) => month.month));
      if (latest !== active) {
        throw new AppError('NOT_LATEST_MONTH', '가장 최근에 시작한 달만 취소할 수 있습니다.');
      }

      const entryCount = await database.entries.where('month').equals(active).count();
      const completionCount = await database.recurringCompletions
        .where('month')
        .equals(active)
        .count();
      if (entryCount > 0 || completionCount > 0) {
        throw new AppError(
          'MONTH_HAS_ENTRIES',
          '사용 내역이나 정기 결제 완료 이력이 있는 달은 취소할 수 없습니다. 먼저 연결된 내역을 삭제해 주세요.',
        );
      }

      const previous = maxMonth(
        allMonths
          .filter((month) => compareMonths(month.month, active) < 0)
          .map((month) => month.month),
      );
      if (!previous) {
        throw new AppError('NO_PREVIOUS_MONTH', '돌아갈 이전 달 기록이 없습니다.');
      }

      await database.monthlyCards.where('month').equals(active).delete();
      await database.months.delete(active);
      await writeActiveMonth(previous, database);
      return previous;
    },
  );
}

/** 이미 존재하는 월로 활성 월을 변경한다. 없는 월은 만들지 않는다. */
export async function setActiveMonth(
  month: string,
  database: AppDatabase = db,
): Promise<void> {
  if (!isValidMonthKey(month)) {
    throw new AppError('INVALID_MONTH', '월 형식이 올바르지 않습니다.');
  }
  const existing = await database.months.get(month);
  if (!existing) {
    throw new AppError('MONTH_NOT_FOUND', '해당 월 기록이 없습니다.');
  }
  await writeActiveMonth(month, database);
}

export async function listMonths(database: AppDatabase = db): Promise<MonthRecord[]> {
  const months = await database.months.toArray();
  return months.sort((a, b) => compareMonths(a.month, b.month));
}

export async function getMonth(
  month: string,
  database: AppDatabase = db,
): Promise<MonthRecord | undefined> {
  return database.months.get(month);
}

export async function listMonthlyCards(
  month: string,
  database: AppDatabase = db,
): Promise<MonthlyCardRecord[]> {
  const snapshots = await database.monthlyCards.where('month').equals(month).toArray();
  return snapshots.sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ko'),
  );
}

export async function getMonthlyCard(
  month: string,
  cardId: string,
  database: AppDatabase = db,
): Promise<MonthlyCardRecord | undefined> {
  return database.monthlyCards.get([month, cardId]);
}
