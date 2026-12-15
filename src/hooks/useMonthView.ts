import { useEffect, useState } from 'react';
import { listMonthEntries } from '../db/entriesRepo';
import { listMonthlyCards } from '../db/monthsRepo';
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
        const [snapshots, entries] = await Promise.all([
          listMonthlyCards(month),
          listMonthEntries(month),
        ]);
        const summary = buildMonthSummary(snapshots, entries);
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
