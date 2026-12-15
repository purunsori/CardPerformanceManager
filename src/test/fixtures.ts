import { db } from '../db/db';
import { createCard } from '../db/cardsRepo';
import { addEntry } from '../db/entriesRepo';
import { ensureMonth } from '../db/monthsRepo';
import { writeActiveMonth } from '../db/metaRepo';
import type { CardRecord, Category } from '../domain/types';

export async function resetAppDatabase(): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.cards,
      db.months,
      db.monthlyCards,
      db.entries,
      db.meta,
      db.recurringItems,
      db.recurringCompletions,
      db.dinnerCalculator,
      db.restoreSafety,
      db.restoreRecovery,
    ],
    async () => {
      await Promise.all([
        db.cards.clear(),
        db.months.clear(),
        db.monthlyCards.clear(),
        db.entries.clear(),
        db.meta.clear(),
        db.recurringItems.clear(),
        db.recurringCompletions.clear(),
        db.dinnerCalculator.clear(),
        db.restoreSafety.clear(),
        db.restoreRecovery.clear(),
      ]);
    },
  );
}

export interface SeedCard {
  name: string;
  target: number;
  rate?: number;
  category?: Category;
}

export interface SeedEntry {
  cardIndex: number;
  amount: number;
}

export interface SeedOptions {
  month: string;
  cards: SeedCard[];
  entries?: SeedEntry[];
  now?: Date;
}

export async function seedMonth(options: SeedOptions): Promise<{ month: string; cards: CardRecord[] }> {
  const now = options.now ?? new Date();
  await writeActiveMonth(options.month, db);

  // 카드를 먼저 만든 뒤 월을 생성해야 과거 월에도 스냅샷이 복사된다.
  const cards: CardRecord[] = [];
  for (const card of options.cards) {
    cards.push(
      await createCard(
        {
          name: card.name,
          rate: card.rate ?? 10,
          target: card.target,
          category: card.category ?? 'required',
        },
        { now },
        db,
      ),
    );
  }

  await ensureMonth(options.month, { now, source: 'manual' }, db);

  for (const entry of options.entries ?? []) {
    const card = cards[entry.cardIndex];
    if (!card) throw new Error(`존재하지 않는 카드 인덱스: ${entry.cardIndex}`);
    await addEntry({ month: options.month, cardId: card.id, amount: entry.amount }, { now }, db);
  }

  return { month: options.month, cards };
}
