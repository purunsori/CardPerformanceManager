import { validateCardValues } from '../domain/card';
import { AppError } from '../domain/errors';
import { parseCardName } from '../domain/money';
import { compareMonths, seoulMonthKey } from '../domain/month';
import type { CardRecord, Category, MonthlyCardRecord } from '../domain/types';
import { db, type AppDatabase } from './db';
import { createId } from './ids';
import { readActiveMonth } from './metaRepo';

export interface CardInput {
  name: string;
  rate: number;
  target: number;
  category: Category;
}

export interface CardOptions {
  now?: Date;
}

function isEditableMonth(month: string, now: Date): boolean {
  return compareMonths(month, seoulMonthKey(now)) >= 0;
}

async function editableSnapshotMonths(
  database: AppDatabase,
  now: Date,
  includeActualMonth = false,
): Promise<string[]> {
  const actualMonth = seoulMonthKey(now);
  const activeMonth = await readActiveMonth(database);
  const targets = new Set<string>();

  if (activeMonth && isEditableMonth(activeMonth, now)) targets.add(activeMonth);
  if (
    includeActualMonth &&
    actualMonth !== activeMonth &&
    (await database.months.get(actualMonth))
  ) {
    targets.add(actualMonth);
  }
  return [...targets];
}

function sortCards(cards: readonly CardRecord[]): CardRecord[] {
  return [...cards].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
  );
}

function normalizeInput(input: CardInput): CardInput {
  const name = parseCardName(input.name);
  if (!name.ok) throw new AppError('INVALID_CARD', name.error);
  const errors = validateCardValues({ ...input, name: name.value });
  const first = errors.name ?? errors.rate ?? errors.target ?? errors.category;
  if (first) {
    throw new AppError('INVALID_CARD', first);
  }
  return { ...input, name: name.value };
}

export async function listActiveCards(database: AppDatabase = db): Promise<CardRecord[]> {
  const cards = await database.cards.toArray();
  return sortCards(cards.filter((card) => card.archivedAt === null));
}

export async function listAllCards(database: AppDatabase = db): Promise<CardRecord[]> {
  return sortCards(await database.cards.toArray());
}

export async function getCard(
  cardId: string,
  database: AppDatabase = db,
): Promise<CardRecord | undefined> {
  return database.cards.get(cardId);
}

async function appendSnapshot(
  database: AppDatabase,
  month: string,
  card: CardRecord,
  nowIso: string,
): Promise<void> {
  const existing = await database.monthlyCards.get([month, card.id]);
  if (existing) return;
  const snapshots = await database.monthlyCards.where('month').equals(month).toArray();
  const maxOrder = snapshots.reduce((max, snapshot) => Math.max(max, snapshot.sortOrder), -1);
  const snapshot: MonthlyCardRecord = {
    month,
    cardId: card.id,
    name: card.name,
    rate: card.rate,
    target: card.target,
    category: card.category,
    sortOrder: maxOrder + 1,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await database.monthlyCards.add(snapshot);
}

/** 카드 생성. 현재(또는 미래) 활성 월 스냅샷에도 반영한다. */
export async function createCard(
  input: CardInput,
  options: CardOptions = {},
  database: AppDatabase = db,
): Promise<CardRecord> {
  const valid = normalizeInput(input);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  return database.transaction(
    'rw',
    [database.cards, database.monthlyCards, database.months, database.meta],
    async () => {
      const cards = await database.cards.toArray();
      const maxOrder = cards.reduce((max, card) => Math.max(max, card.sortOrder), -1);
      const card: CardRecord = {
        id: createId(),
        name: valid.name,
        rate: valid.rate,
        target: valid.target,
        category: valid.category,
        sortOrder: maxOrder + 1,
        archivedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await database.cards.add(card);

      const activeMonth = await readActiveMonth(database);
      const actualMonth = seoulMonthKey(now);
      // 미래 월이 활성 월이어도 실제 현재 월을 사용할 수 있도록 한다.
      // 실제 현재 월 기록이 아직 없으면 기존 활성 카드와 함께 한 번만 생성한다.
      if (
        activeMonth &&
        compareMonths(activeMonth, actualMonth) > 0 &&
        !(await database.months.get(actualMonth))
      ) {
        await database.months.add({ month: actualMonth, createdAt: nowIso, source: 'auto' });
        for (const existingCard of sortCards(
          (await database.cards.toArray()).filter((item) => item.archivedAt === null),
        )) {
          await appendSnapshot(database, actualMonth, existingCard, nowIso);
        }
      }
      for (const month of await editableSnapshotMonths(database, now, true)) {
        await appendSnapshot(database, month, card, nowIso);
      }
      return card;
    },
  );
}

/**
 * 카드 수정.
 * 기본 설정(미래 월 기본값)과 활성 월 스냅샷에 반영하고, 과거 월 스냅샷은 보존한다.
 */
export async function updateCard(
  cardId: string,
  input: CardInput,
  options: CardOptions = {},
  database: AppDatabase = db,
): Promise<CardRecord> {
  const valid = normalizeInput(input);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  return database.transaction(
    'rw',
    [database.cards, database.monthlyCards, database.months, database.meta],
    async () => {
      const card = await database.cards.get(cardId);
      if (!card) throw new AppError('CARD_NOT_FOUND', '카드를 찾을 수 없습니다.');

      const updated: CardRecord = {
        ...card,
        name: valid.name,
        rate: valid.rate,
        target: valid.target,
        category: valid.category,
        updatedAt: nowIso,
      };
      await database.cards.put(updated);

      for (const month of await editableSnapshotMonths(database, now)) {
        const snapshot = await database.monthlyCards.get([month, cardId]);
        if (snapshot) {
          await database.monthlyCards.put({
            ...snapshot,
            name: valid.name,
            rate: valid.rate,
            target: valid.target,
            category: valid.category,
            updatedAt: nowIso,
          });
        } else if (card.archivedAt === null) {
          await appendSnapshot(database, month, updated, nowIso);
        }
      }

      return updated;
    },
  );
}

/**
 * 카드 삭제(보관 처리).
 * 실제 현재 월과 과거 월 스냅샷, 모든 사용 내역은 보존한다.
 * 미래 월 스냅샷은 제거해 다음 달부터 새로 포함하지 않으며, 기존 내역은 조회 시 복구한다.
 */
export async function archiveCard(
  cardId: string,
  options: CardOptions = {},
  database: AppDatabase = db,
): Promise<void> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  await database.transaction(
    'rw',
    [database.cards, database.monthlyCards, database.meta],
    async () => {
      const card = await database.cards.get(cardId);
      if (!card) throw new AppError('CARD_NOT_FOUND', '카드를 찾을 수 없습니다.');
      if (card.archivedAt !== null) return;

      await database.cards.put({ ...card, archivedAt: nowIso, updatedAt: nowIso });

      const actualMonth = seoulMonthKey(now);
      const snapshots = await database.monthlyCards.where('cardId').equals(cardId).toArray();
      for (const snapshot of snapshots) {
        if (compareMonths(snapshot.month, actualMonth) > 0) {
          await database.monthlyCards.delete([snapshot.month, cardId]);
        } else {
          await database.monthlyCards.put({ ...snapshot, archivedAt: nowIso, updatedAt: nowIso });
        }
      }
    },
  );
}

/** 카드 표시 순서 변경. 활성 월 스냅샷 순서도 함께 맞춘다. */
export async function moveCard(
  cardId: string,
  direction: 'up' | 'down',
  options: CardOptions = {},
  database: AppDatabase = db,
): Promise<boolean> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  return database.transaction(
    'rw',
    [database.cards, database.monthlyCards, database.meta],
    async () => {
      const cards = await listActiveCards(database);
      const index = cards.findIndex((card) => card.id === cardId);
      if (index < 0) throw new AppError('CARD_NOT_FOUND', '카드를 찾을 수 없습니다.');
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= cards.length) return false;

      const reordered = [...cards];
      const [moved] = reordered.splice(index, 1);
      if (!moved) return false;
      reordered.splice(targetIndex, 0, moved);

      const activeMonth = await readActiveMonth(database);
      const canUpdateSnapshot = activeMonth !== null && isEditableMonth(activeMonth, now);
      const snapshots = canUpdateSnapshot
        ? await database.monthlyCards.where('month').equals(activeMonth).toArray()
        : [];
      const snapshotByCard = new Map(snapshots.map((snapshot) => [snapshot.cardId, snapshot]));

      await Promise.all(
        reordered.map(async (card, order) => {
          if (card.sortOrder !== order) {
            await database.cards.put({ ...card, sortOrder: order, updatedAt: nowIso });
          }
          const snapshot = snapshotByCard.get(card.id);
          if (snapshot && snapshot.sortOrder !== order) {
            await database.monthlyCards.put({ ...snapshot, sortOrder: order, updatedAt: nowIso });
          }
        }),
      );

      return true;
    },
  );
}
