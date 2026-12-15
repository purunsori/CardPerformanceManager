import { AppError } from '../domain/errors';
import { MAX_AMOUNT, formatNumber } from '../domain/money';
import { compareMonths, isValidMonthKey, seoulMonthKey } from '../domain/month';
import type { EntryRecord } from '../domain/types';
import { db, type AppDatabase } from './db';
import { createId } from './ids';

export interface EntryOptions {
  now?: Date;
}

function assertEditableMonth(month: string, now: Date): void {
  if (!isValidMonthKey(month)) {
    throw new AppError('INVALID_MONTH', '월 형식이 올바르지 않습니다.');
  }
  if (compareMonths(month, seoulMonthKey(now)) < 0) {
    throw new AppError('READ_ONLY_MONTH', '지난 달 기록은 조회만 가능합니다.');
  }
}

function assertAmount(amount: number): void {
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
    throw new AppError('INVALID_AMOUNT', '금액은 정수로 입력해 주세요.');
  }
  if (amount <= 0) {
    throw new AppError('INVALID_AMOUNT', '금액은 1원 이상이어야 합니다.');
  }
  if (amount > MAX_AMOUNT) {
    throw new AppError('INVALID_AMOUNT', `금액은 ${formatNumber(MAX_AMOUNT)}원 이하여야 합니다.`);
  }
}

function assertSafeTotal(existingTotal: number, delta: number): void {
  const next = existingTotal + delta;
  if (!Number.isSafeInteger(existingTotal) || !Number.isSafeInteger(next)) {
    throw new AppError('AMOUNT_OVERFLOW', '누적 금액이 너무 커서 저장할 수 없습니다.');
  }
}

function sortEntries(entries: readonly EntryRecord[]): EntryRecord[] {
  return [...entries].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
}

export async function listMonthEntries(
  month: string,
  database: AppDatabase = db,
): Promise<EntryRecord[]> {
  const entries = await database.entries.where('month').equals(month).toArray();
  return sortEntries(entries);
}

export async function listCardEntries(
  month: string,
  cardId: string,
  database: AppDatabase = db,
): Promise<EntryRecord[]> {
  const entries = await database.entries.where('[month+cardId]').equals([month, cardId]).toArray();
  return sortEntries(entries);
}

export async function getEntry(
  entryId: string,
  database: AppDatabase = db,
): Promise<EntryRecord | undefined> {
  return database.entries.get(entryId);
}

/** 사용금액 등록 */
export async function addEntry(
  input: { month: string; cardId: string; amount: number },
  options: EntryOptions = {},
  database: AppDatabase = db,
): Promise<EntryRecord> {
  const now = options.now ?? new Date();
  assertEditableMonth(input.month, now);
  assertAmount(input.amount);
  const nowIso = now.toISOString();

  return database.transaction('rw', [database.entries, database.monthlyCards], async () => {
    const snapshot = await database.monthlyCards.get([input.month, input.cardId]);
    if (!snapshot) {
      throw new AppError('CARD_NOT_IN_MONTH', '이 달에 등록된 카드가 아닙니다.');
    }

    const existing = await database.entries
      .where('[month+cardId]')
      .equals([input.month, input.cardId])
      .toArray();
    const existingTotal = existing.reduce((sum, entry) => sum + entry.amount, 0);
    assertSafeTotal(existingTotal, input.amount);

    const entry: EntryRecord = {
      id: createId(),
      month: input.month,
      cardId: input.cardId,
      amount: input.amount,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await database.entries.add(entry);
    return entry;
  });
}

/** 사용금액 수정 */
export async function updateEntry(
  entryId: string,
  amount: number,
  options: EntryOptions = {},
  database: AppDatabase = db,
): Promise<EntryRecord> {
  const now = options.now ?? new Date();
  assertAmount(amount);
  const nowIso = now.toISOString();

  return database.transaction('rw', [database.entries], async () => {
    const entry = await database.entries.get(entryId);
    if (!entry) throw new AppError('ENTRY_NOT_FOUND', '내역을 찾을 수 없습니다.');
    assertEditableMonth(entry.month, now);

    const siblings = await database.entries
      .where('[month+cardId]')
      .equals([entry.month, entry.cardId])
      .toArray();
    const othersTotal = siblings
      .filter((item) => item.id !== entryId)
      .reduce((sum, item) => sum + item.amount, 0);
    assertSafeTotal(othersTotal, amount);

    const updated: EntryRecord = { ...entry, amount, updatedAt: nowIso };
    await database.entries.put(updated);
    return updated;
  });
}

/** 사용금액 삭제 */
export async function deleteEntry(
  entryId: string,
  options: EntryOptions = {},
  database: AppDatabase = db,
): Promise<void> {
  const now = options.now ?? new Date();
  await database.transaction('rw', [database.entries], async () => {
    const entry = await database.entries.get(entryId);
    if (!entry) throw new AppError('ENTRY_NOT_FOUND', '내역을 찾을 수 없습니다.');
    assertEditableMonth(entry.month, now);
    await database.entries.delete(entryId);
  });
}
