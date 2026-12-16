import { useEffect, useState } from 'react';
import { listAllCards } from '../db/cardsRepo';
import { listMonthEntries } from '../db/entriesRepo';
import { listMonthlyCards } from '../db/monthsRepo';
import { listMonthCompletions, listRecurringItems } from '../db/recurringRepo';
import { buildMonthSummary, type MonthSummary } from '../domain/calculations';
import { toErrorMessage } from '../domain/errors';
import type { EntryRecord, MonthlyCardRecord } from '../domain/types';

export interface MonthView {
  month: string;
  snapshots: MonthlyCardRecord[];
  entries: EntryRecord[];
  summary: MonthSummary;
}

export interface MonthViewState {
  loading: boolean;
  data: MonthView | null;
  error: string | null;
}

/** 특정 월의 카드 스냅샷·사용 내역·집계를 불러온다. */
export function useMonthView(month: string | null, refreshToken: number): MonthViewState {
  const [state, setState] = useState<MonthViewState>({ loading: true, data: null, error: null });

  useEffect(() => {
    let cancelled = false;
    if (!month) {
      setState({ loading: false, data: null, error: null });
      return;
    }

    setState((previous) => ({ ...previous, loading: true, error: null }));
    void (async () => {
      try {
        const [storedSnapshots, entries, cards, recurringItems, completions] = await Promise.all([
          listMonthlyCards(month),
          listMonthEntries(month),
          listAllCards(),
          listRecurringItems(),
          listMonthCompletions(month),
        ]);
        const completedItemIds = new Set(completions.map((completion) => completion.itemId));
        const scheduledAmountsByCard = new Map<string, number>();
        for (const item of recurringItems) {
          if (completedItemIds.has(item.id)) continue;
          scheduledAmountsByCard.set(
            item.cardId,
            (scheduledAmountsByCard.get(item.cardId) ?? 0) + item.amount,
          );
        }
        const cardById = new Map(cards.map((card) => [card.id, card]));
        const snapshots = storedSnapshots.map((snapshot) => ({
          ...snapshot,
          archivedAt: cardById.get(snapshot.cardId)?.archivedAt ?? snapshot.archivedAt ?? null,
        }));
        const snapshotCardIds = new Set(snapshots.map((snapshot) => snapshot.cardId));
        let nextSortOrder =
          snapshots.reduce((max, snapshot) => Math.max(max, snapshot.sortOrder), -1) + 1;
        // 구버전에서 스냅샷이 제거된 카드의 기존 내역을 읽기 전용으로 복구한다.
        for (const entry of entries) {
          if (snapshotCardIds.has(entry.cardId)) continue;
          snapshotCardIds.add(entry.cardId);
          const card = cardById.get(entry.cardId);
          if (!card) continue;
          snapshots.push({
            month,
            cardId: card.id,
            name: card.name,
            rate: card.rate,
            target: card.target,
            category: card.category,
            sortOrder: nextSortOrder++,
            archivedAt: card.archivedAt,
            createdAt: card.createdAt,
            updatedAt: card.updatedAt,
          });
        }
        const summary = buildMonthSummary(snapshots, entries, scheduledAmountsByCard);
        if (!cancelled) {
          setState({ loading: false, data: { month, snapshots, entries, summary }, error: null });
        }
      } catch (error) {
        if (!cancelled) {
          setState({ loading: false, data: null, error: toErrorMessage(error) });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [month, refreshToken]);

  return state;
}
