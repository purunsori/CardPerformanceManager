import { AppError } from '../domain/errors';
import { MAX_AMOUNT, formatNumber, isValidAmount } from '../domain/money';
import { isValidMonthKey, monthLabel } from '../domain/month';
import { parseRecurringItemName } from '../domain/recurring';
import type {
  CardRecord,
  EntryRecord,
  RecurringCompletionRecord,
  RecurringItemRecord,
} from '../domain/types';
import { db, type AppDatabase } from './db';
import { createId } from './ids';

export interface RecurringItemInput {
  cardId: string;
  name: string;
  amount: number;
}

export interface RecurringItemOptions {
  now?: Date;
}

function sortRecurringItems(items: readonly RecurringItemRecord[]): RecurringItemRecord[] {
  return [...items].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

function assertValidMonth(month: string): void {
  if (!isValidMonthKey(month)) {
    throw new AppError('INVALID_MONTH', '월 형식이 올바르지 않습니다.');
  }
}

function assertValidAmount(amount: number, message?: string): void {
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
    throw new AppError('INVALID_AMOUNT', '금액은 정수로 입력해 주세요.');
  }
  if (amount <= 0) {
    throw new AppError('INVALID_AMOUNT', message ?? '금액은 1원 이상이어야 합니다.');
  }
  if (amount > MAX_AMOUNT) {
    throw new AppError('INVALID_AMOUNT', `금액은 ${formatNumber(MAX_AMOUNT)}원 이하여야 합니다.`);
  }
}

function normalizeInput(input: RecurringItemInput): RecurringItemInput {
  const name = parseRecurringItemName(input.name);
  if (!name.ok) throw new AppError('INVALID_RECURRING_ITEM', name.error);
  if (!input.cardId.trim()) {
    throw new AppError('INVALID_RECURRING_ITEM', '결제 카드를 선택해 주세요.');
  }
  if (!isValidAmount(input.amount)) {
    throw new AppError('INVALID_AMOUNT', '결제금액은 1원 이상 999,999,999원 이하의 정수여야 합니다.');
  }
  return { cardId: input.cardId, name: name.value, amount: input.amount };
}

async function assertActiveCard(
  database: AppDatabase,
  cardId: string,
): Promise<CardRecord> {
  const card = await database.cards.get(cardId);
  if (!card) {
    throw new AppError('CARD_NOT_FOUND', '선택한 카드를 찾을 수 없습니다.');
  }
  if (card.archivedAt !== null) {
    throw new AppError(
      'CARD_ARCHIVED',
      '보관되거나 삭제된 카드는 정기 결제 항목에 사용할 수 없습니다. 다른 카드를 선택해 주세요.',
    );
  }
  return card;
}

export async function listRecurringItems(
  database: AppDatabase = db,
): Promise<RecurringItemRecord[]> {
  return sortRecurringItems(await database.recurringItems.toArray());
}

export async function getRecurringItem(
  itemId: string,
  database: AppDatabase = db,
): Promise<RecurringItemRecord | undefined> {
  return database.recurringItems.get(itemId);
}

/** 정기 결제 항목 등록. 특정 월에 종속되지 않는 공통 데이터로 저장한다. */
export async function createRecurringItem(
  input: RecurringItemInput,
  options: RecurringItemOptions = {},
  database: AppDatabase = db,
): Promise<RecurringItemRecord> {
  const valid = normalizeInput(input);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  return database.transaction('rw', [database.recurringItems, database.cards], async () => {
    await assertActiveCard(database, valid.cardId);
    const items = await database.recurringItems.toArray();
    const maxOrder = items.reduce((max, item) => Math.max(max, item.sortOrder), -1);
    const item: RecurringItemRecord = {
      id: createId(),
      cardId: valid.cardId,
      name: valid.name,
      amount: valid.amount,
      sortOrder: maxOrder + 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await database.recurringItems.add(item);
    return item;
  });
}

/**
 * 정기 결제 항목 수정.
 * 항목 자체만 변경하며 이미 저장된 월별 완료 이력과 사용내역 스냅샷은 건드리지 않는다.
 */
export async function updateRecurringItem(
  itemId: string,
  input: RecurringItemInput,
  options: RecurringItemOptions = {},
  database: AppDatabase = db,
): Promise<RecurringItemRecord> {
  const valid = normalizeInput(input);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  return database.transaction('rw', [database.recurringItems, database.cards], async () => {
    const item = await database.recurringItems.get(itemId);
    if (!item) {
      throw new AppError('RECURRING_ITEM_NOT_FOUND', '정기 결제 항목을 찾을 수 없습니다.');
    }
    await assertActiveCard(database, valid.cardId);
    const updated: RecurringItemRecord = {
      ...item,
      cardId: valid.cardId,
      name: valid.name,
      amount: valid.amount,
      updatedAt: nowIso,
    };
    await database.recurringItems.put(updated);
    return updated;
  });
}

/** 정기 결제 항목 삭제. 과거 완료 이력과 카드 사용내역은 그대로 보존한다. */
export async function deleteRecurringItem(
  itemId: string,
  database: AppDatabase = db,
): Promise<void> {
  await database.transaction('rw', [database.recurringItems], async () => {
    const item = await database.recurringItems.get(itemId);
    if (!item) {
      throw new AppError('RECURRING_ITEM_NOT_FOUND', '정기 결제 항목을 찾을 수 없습니다.');
    }
    await database.recurringItems.delete(itemId);
  });
}

/** 정기 결제 항목 표시 순서 변경. */
export async function moveRecurringItem(
  itemId: string,
  direction: 'up' | 'down',
  options: RecurringItemOptions = {},
  database: AppDatabase = db,
): Promise<boolean> {
  const nowIso = (options.now ?? new Date()).toISOString();

  return database.transaction('rw', [database.recurringItems], async () => {
    const items = await listRecurringItems(database);
    const index = items.findIndex((item) => item.id === itemId);
    if (index < 0) {
      throw new AppError('RECURRING_ITEM_NOT_FOUND', '정기 결제 항목을 찾을 수 없습니다.');
    }
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= items.length) return false;

    const reordered = [...items];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return false;
    reordered.splice(targetIndex, 0, moved);

    await Promise.all(
      reordered.map(async (item, order) => {
        if (item.sortOrder !== order) {
          await database.recurringItems.put({ ...item, sortOrder: order, updatedAt: nowIso });
        }
      }),
    );
    return true;
  });
}

export async function listMonthCompletions(
  month: string,
  database: AppDatabase = db,
): Promise<RecurringCompletionRecord[]> {
  const completions = await database.recurringCompletions.where('month').equals(month).toArray();
  return [...completions].sort(
    (a, b) => a.completedAt.localeCompare(b.completedAt) || a.itemId.localeCompare(b.itemId),
  );
}

export function countMonthCompletions(month: string, database: AppDatabase = db): Promise<number> {
  return database.recurringCompletions.where('month').equals(month).count();
}

export async function getRecurringCompletion(
  month: string,
  itemId: string,
  database: AppDatabase = db,
): Promise<RecurringCompletionRecord | undefined> {
  return database.recurringCompletions.get([month, itemId]);
}

/**
 * 정기 결제 완료 처리.
 * 완료 이력 생성과 카드 사용내역 등록을 하나의 트랜잭션에서 처리한다.
 * 동일 항목은 동일 월에 한 번만 완료할 수 있다.
 */
export async function completeRecurringItem(
  input: { month: string; itemId: string; amount: number },
  options: RecurringItemOptions = {},
  database: AppDatabase = db,
): Promise<{ entry: EntryRecord; completion: RecurringCompletionRecord }> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  assertValidMonth(input.month);
  assertValidAmount(input.amount, '실제 결제금액은 1원 이상이어야 합니다.');

  return database.transaction(
    'rw',
    [
      database.recurringItems,
      database.recurringCompletions,
      database.entries,
      database.monthlyCards,
      database.cards,
    ],
    async () => {
      const item = await database.recurringItems.get(input.itemId);
      if (!item) {
        throw new AppError('RECURRING_ITEM_NOT_FOUND', '정기 결제 항목을 찾을 수 없습니다.');
      }

      const existing = await database.recurringCompletions.get([input.month, input.itemId]);
      if (existing) {
        throw new AppError(
          'ALREADY_COMPLETED',
          `${monthLabel(input.month)}에 이미 완료 처리된 정기 결제 항목입니다.`,
        );
      }

      const card = await database.cards.get(item.cardId);
      if (!card || card.archivedAt !== null) {
        throw new AppError(
          'CARD_ARCHIVED',
          '보관되거나 삭제된 카드는 결제 완료 처리에 사용할 수 없습니다.',
        );
      }

      const snapshot = await database.monthlyCards.get([input.month, item.cardId]);
      if (!snapshot) {
        throw new AppError('CARD_NOT_IN_MONTH', '이 달에 등록된 카드가 아닙니다.');
      }

      const siblings = await database.entries
        .where('[month+cardId]')
        .equals([input.month, item.cardId])
        .toArray();
      const existingTotal = siblings.reduce((sum, entry) => sum + entry.amount, 0);
      const nextTotal = existingTotal + input.amount;
      if (!Number.isSafeInteger(existingTotal) || !Number.isSafeInteger(nextTotal)) {
        throw new AppError('AMOUNT_OVERFLOW', '누적 금액이 너무 커서 저장할 수 없습니다.');
      }

      const entry: EntryRecord = {
        id: createId(),
        month: input.month,
        cardId: item.cardId,
        amount: input.amount,
        source: 'recurring',
        recurringItemId: item.id,
        label: item.name,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await database.entries.add(entry);

      const completion: RecurringCompletionRecord = {
        month: input.month,
        itemId: item.id,
        cardId: item.cardId,
        cardName: snapshot.name || card.name,
        itemName: item.name,
        plannedAmount: item.amount,
        amount: input.amount,
        entryId: entry.id,
        completedAt: nowIso,
        updatedAt: nowIso,
      };
      await database.recurringCompletions.add(completion);
      return { entry, completion };
    },
  );
}

/**
 * 정기 결제 완료 취소.
 * 연결된 사용내역과 완료 이력만 삭제하며 다른 내역/월은 건드리지 않는다.
 */
export async function cancelRecurringCompletion(
  month: string,
  itemId: string,
  database: AppDatabase = db,
): Promise<void> {
  assertValidMonth(month);
  await database.transaction('rw', [database.recurringCompletions, database.entries], async () => {
    const completion = await database.recurringCompletions.get([month, itemId]);
    if (!completion) {
      throw new AppError('COMPLETION_NOT_FOUND', '정기 결제 완료 이력을 찾을 수 없습니다.');
    }
    const entry = await database.entries.get(completion.entryId);
    if (entry) {
      await database.entries.delete(completion.entryId);
    }
    await database.recurringCompletions.delete([month, itemId]);
  });
}
