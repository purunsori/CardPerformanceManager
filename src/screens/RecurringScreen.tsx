import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../app/AppContext';
import { ErrorBanner, InfoBanner } from '../components/Banners';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  FunnelIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '../components/Icons';
import { RecurringCompleteDialog } from '../components/RecurringCompleteDialog';
import { RecurringItemDialog } from '../components/RecurringItemDialog';
import { ScreenHeader } from '../components/ScreenHeader';
import { SkipLink } from '../components/SkipLink';
import { listAllCards } from '../db/cardsRepo';
import {
  cancelRecurringCompletion,
  completeRecurringItem,
  createRecurringItem,
  deleteRecurringItem,
  listMonthCompletions,
  listRecurringItems,
  moveRecurringItem,
  updateRecurringItem,
  type RecurringItemInput,
} from '../db/recurringRepo';
import { listMonths, listMonthlyCards } from '../db/monthsRepo';
import { AppError, toErrorMessage } from '../domain/errors';
import { formatWon, safeSum } from '../domain/money';
import {
  compareMonths,
  formatSeoulDateTime,
  isValidMonthKey,
  monthLabel,
} from '../domain/month';
import type {
  CardRecord,
  MonthRecord,
  MonthlyCardRecord,
  RecurringCompletionRecord,
  RecurringItemRecord,
} from '../domain/types';

type ItemFormState =
  | { mode: 'create' }
  | { mode: 'edit'; item: RecurringItemRecord };

type StatusFilter = 'all' | 'incomplete' | 'completed';

/**
 * 정기 결제 항목 관리 화면.
 * 항목 자체는 모든 달에 공통이며, 완료 상태와 사용 내역은 선택한 월에만 반영된다.
 */
export function RecurringScreen() {
  const { ready, bootError, retryBoot, activeMonth, refreshToken, bump } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('month');
  const month = requested && isValidMonthKey(requested) ? requested : activeMonth;
  const cardFilter = searchParams.get('cardId') || null;
  const statusParam = searchParams.get('status');
  const statusFilter: StatusFilter =
    statusParam === 'completed'
      ? 'completed'
      : statusParam === 'incomplete' || searchParams.get('incomplete') === '1'
        ? 'incomplete'
        : 'all';
  const filterActive = Boolean(cardFilter || statusFilter !== 'all');

  const [items, setItems] = useState<RecurringItemRecord[]>([]);
  const [completions, setCompletions] = useState<RecurringCompletionRecord[]>([]);
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [snapshots, setSnapshots] = useState<MonthlyCardRecord[]>([]);
  const [months, setMonths] = useState<MonthRecord[]>([]);
  const [dataMonth, setDataMonth] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [filterOpen, setFilterOpen] = useState(false);

  const [formState, setFormState] = useState<ItemFormState | null>(null);
  const [completingItem, setCompletingItem] = useState<RecurringItemRecord | null>(null);
  const [pendingCancel, setPendingCancel] = useState<RecurringCompletionRecord | null>(null);
  const [pendingDelete, setPendingDelete] = useState<RecurringItemRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    if (!month) {
      setItems([]);
      setCompletions([]);
      setSnapshots([]);
      setDataMonth(null);
      return;
    }

    setLoadError(null);
    void (async () => {
      try {
        const [itemList, completionList, cardList, snapshotList, monthList] = await Promise.all([
          listRecurringItems(),
          listMonthCompletions(month),
          listAllCards(),
          listMonthlyCards(month),
          listMonths(),
        ]);
        if (cancelled) return;
        setItems(itemList);
        setCompletions(completionList);
        setCards(cardList);
        setSnapshots(snapshotList);
        setMonths(monthList);
        setDataMonth(month);
      } catch (error) {
        if (!cancelled) setLoadError(toErrorMessage(error));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, month, refreshToken]);

  const activeCards = useMemo(() => cards.filter((card) => card.archivedAt === null), [cards]);
  const cardById = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);
  const snapshotByCardId = useMemo(
    () => new Map(snapshots.map((snapshot) => [snapshot.cardId, snapshot])),
    [snapshots],
  );
  const completionByItem = useMemo(
    () => new Map(completions.map((completion) => [completion.itemId, completion])),
    [completions],
  );
  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const orphanCompletions = useMemo(
    () => completions.filter((completion) => !itemsById.has(completion.itemId)),
    [completions, itemsById],
  );
  const monthOptions = useMemo(() => {
    const keys = months.map((entry) => entry.month);
    if (month && !keys.includes(month)) keys.push(month);
    return keys.sort(compareMonths);
  }, [months, month]);

  const filterCardOptions = useMemo(() => {
    const options = snapshots.map((snapshot) => ({
      id: snapshot.cardId,
      name: snapshot.name,
    }));
    if (cardFilter && !options.some((option) => option.id === cardFilter)) {
      options.push({
        id: cardFilter,
        name:
          cardById.get(cardFilter)?.name ??
          snapshotByCardId.get(cardFilter)?.name ??
          '선택한 카드',
      });
    }
    return options;
  }, [snapshots, cardFilter, cardById, snapshotByCardId]);

  const visibleItems = useMemo(
    () =>
      items.filter((item) => {
        if (cardFilter && item.cardId !== cardFilter) return false;
        const completed = completionByItem.has(item.id);
        if (statusFilter === 'incomplete') return !completed;
        if (statusFilter === 'completed') return completed;
        return true;
      }),
    [items, cardFilter, statusFilter, completionByItem],
  );
  // 월별 전체 요약은 필터와 무관하게 이 달 전체 항목·완료를 기준으로 계산한다.
  const totalScheduledSum = useMemo(() => safeSum(items.map((item) => item.amount)), [items]);
  const totalCompletedSum = useMemo(
    () => safeSum(completions.map((item) => item.amount)),
    [completions],
  );
  // 필터 결과 합계: 미완료는 예정 금액, 완료는 실제 결제금액을 합산한다.
  const filterResultSum = useMemo(
    () =>
      safeSum(
        visibleItems.map((item) => completionByItem.get(item.id)?.amount ?? item.amount),
      ),
    [visibleItems, completionByItem],
  );
  const activeFilterText = `${
    cardFilter
      ? (snapshotByCardId.get(cardFilter)?.name ??
        cardById.get(cardFilter)?.name ??
        '선택한 카드')
      : '전체 카드'
  } · ${statusFilter === 'incomplete' ? '미완료' : statusFilter === 'completed' ? '완료' : '전체'}`;

  const buildFilterParams = (nextMonth: string | null, nextCardId: string | null, nextStatus: StatusFilter) => {
    const params = new URLSearchParams();
    if (nextMonth && nextMonth !== activeMonth) params.set('month', nextMonth);
    if (nextCardId) params.set('cardId', nextCardId);
    if (nextStatus !== 'all') params.set('status', nextStatus);
    return params;
  };

  // 필터·조회 월 변경은 화면 내부 상태이므로 브라우저 이력을 쌓지 않는다.
  const clearFilter = () => {
    setSearchParams(buildFilterParams(month, null, 'all'), { replace: true });
    setFeedback(null);
  };

  const handleCardFilterChange = (nextCardId: string) => {
    setSearchParams(buildFilterParams(month, nextCardId || null, statusFilter), { replace: true });
    setFeedback(null);
  };

  const handleStatusFilterChange = (nextStatus: StatusFilter) => {
    setSearchParams(buildFilterParams(month, cardFilter, nextStatus), { replace: true });
    setFeedback(null);
  };

  const goToMonth = (target: string) => {
    setSearchParams(buildFilterParams(target, cardFilter, statusFilter), { replace: true });
    setFeedback(null);
    setFormState(null);
    setCompletingItem(null);
    setPendingCancel(null);
    setPendingDelete(null);
  };

  const handleItemSubmit = async (input: RecurringItemInput) => {
    if (!formState) return;
    if (formState.mode === 'create') {
      await createRecurringItem(input);
      setFormState(null);
      setFeedback({ tone: 'success', text: '정기 결제 항목을 추가했습니다.' });
    } else {
      await updateRecurringItem(formState.item.id, input);
      setFormState(null);
      setFeedback({
        tone: 'success',
        text: '정기 결제 항목을 수정했습니다. 기존 완료 이력과 사용 내역은 변경되지 않습니다.',
      });
    }
    bump();
  };

  const handleMove = async (itemId: string, direction: 'up' | 'down') => {
    setFeedback(null);
    try {
      const moved = await moveRecurringItem(itemId, direction);
      if (moved) bump();
    } catch (error) {
      setFeedback({ tone: 'error', text: toErrorMessage(error) });
    }
  };

  const handleCompleteConfirm = async (itemId: string, amount: number) => {
    if (!month) throw new AppError('INVALID_MONTH', '월 정보를 찾을 수 없습니다.');
    const item = items.find((entry) => entry.id === itemId);
    await completeRecurringItem({ month, itemId, amount });
    setCompletingItem(null);
    setFeedback({
      tone: 'success',
      text: `${monthLabel(month)} ${item?.name ?? '정기 결제'} ${formatWon(amount)} 완료 처리했습니다.`,
    });
    bump();
  };

  const handleCancelCompletion = async () => {
    if (!pendingCancel) return;
    setCancelling(true);
    try {
      await cancelRecurringCompletion(pendingCancel.month, pendingCancel.itemId);
      setPendingCancel(null);
      setFeedback({
        tone: 'success',
        text: '완료 처리를 취소하고 연결된 사용 내역을 삭제했습니다.',
      });
      bump();
    } catch (error) {
      setPendingCancel(null);
      setFeedback({ tone: 'error', text: toErrorMessage(error) });
    } finally {
      setCancelling(false);
    }
  };

  const handleDeleteItem = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteRecurringItem(pendingDelete.id);
      setPendingDelete(null);
      setFeedback({
        tone: 'success',
        text: '정기 결제 항목을 삭제했습니다. 과거 완료 이력과 사용 내역은 유지됩니다.',
      });
      bump();
    } catch (error) {
      setPendingDelete(null);
      setFeedback({ tone: 'error', text: toErrorMessage(error) });
    } finally {
      setDeleting(false);
    }
  };

  if (!ready) {
    return (
      <div className="app-shell">
        <main
          id="main"
          tabIndex={-1}
          className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
        >
          {bootError ? (
            <ErrorBanner message={bootError} onRetry={retryBoot} />
          ) : (
            <p role="status" className="text-sm text-slate-500">
              불러오는 중...
            </p>
          )}
        </main>
      </div>
    );
  }

  const showContent = month !== null && dataMonth === month;
  const completingCardName = completingItem
    ? (snapshotByCardId.get(completingItem.cardId)?.name ??
      cardById.get(completingItem.cardId)?.name ??
      '알 수 없는 카드')
    : '';
  const deleteCompletion = pendingDelete ? completionByItem.get(pendingDelete.id) : undefined;

  return (
    <div className="app-shell pb-10">
      <SkipLink />
      <ScreenHeader
        title="정기 결제 항목"
        subtitle={month ? monthLabel(month) : undefined}
        fallbackTo="/"
        returnTo={month && month !== activeMonth ? `/?month=${month}` : '/'}
      />

      <main id="main" tabIndex={-1} className="flex-1 space-y-4 px-4 pt-4">
        {loadError ? <ErrorBanner message={loadError} onRetry={bump} /> : null}
        {feedback ? <InfoBanner tone={feedback.tone}>{feedback.text}</InfoBanner> : null}

        {!month ? (
          <InfoBanner tone="warning">기준 월 정보를 찾을 수 없습니다.</InfoBanner>
        ) : null}

        <section aria-label="조회 월 선택" className="panel">
          <label htmlFor="recurring-month" className="label">
            기준 월
          </label>
          <select
            id="recurring-month"
            className="field-input mt-1"
            value={month ?? ''}
            onChange={(event) => goToMonth(event.target.value)}
            disabled={!month || monthOptions.length === 0}
          >
            {monthOptions.map((key) => (
              <option key={key} value={key}>
                {monthLabel(key)}
                {key === activeMonth ? ' (현재 작업 월)' : ''}
              </option>
            ))}
          </select>
          <p className="hint mt-1">
            항목은 모든 달에 공통으로 유지되며, 완료 상태와 사용 내역은 선택한 달에만 반영됩니다.
            과거 달의 완료 이력도 확인하고 완료·취소할 수 있습니다.
          </p>
        </section>

        {showContent && month ? (
          <>
            <section aria-label="정기 결제 요약" className="panel">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold">이 달의 정기 결제</h2>
                <span className="badge bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                  {monthLabel(month)}
                </span>
              </div>
              <dl className="metric-grid mt-3 gap-2">
                <div className="rounded-xl bg-slate-50 p-2 text-center dark:bg-slate-950/60">
                  <dt className="hint">전체 예정 금액</dt>
                  <dd className="tabular mt-1 text-base font-bold">
                    {totalScheduledSum.ok ? formatWon(totalScheduledSum.value) : '계산 불가'}
                  </dd>
                </div>
                <div className="rounded-xl bg-slate-50 p-2 text-center dark:bg-slate-950/60">
                  <dt className="hint">완료 금액</dt>
                  <dd className="tabular mt-1 text-base font-bold text-indigo-600 dark:text-indigo-400">
                    {totalCompletedSum.ok ? formatWon(totalCompletedSum.value) : '계산 불가'}
                  </dd>
                </div>
                <div className="rounded-xl bg-slate-50 p-2 text-center dark:bg-slate-950/60">
                  <dt className="hint">완료 항목</dt>
                  <dd className="tabular mt-1 text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    {completions.length}개
                  </dd>
                </div>
              </dl>
              <p className="hint mt-2">
                등록 항목 {items.length}개 · 이 달 완료 {completions.length}개
              </p>
            </section>

            <section aria-labelledby="recurring-items-heading" className="space-y-3">
              <div>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 id="recurring-items-heading" className="text-sm font-bold">
                      정기 결제 항목 목록
                    </h2>
                    <p className="hint mt-0.5">{monthLabel(month)} 기준</p>
                  </div>
                <button
                  type="button"
                  className={`btn-ghost min-h-11 min-w-11 shrink-0 px-2 ${
                    filterActive
                      ? 'text-indigo-600 dark:text-indigo-300'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                  aria-label={filterOpen ? '필터 접기' : '필터 펼치기'}
                  aria-expanded={filterOpen}
                  onClick={() => setFilterOpen((open) => !open)}
                >
                  <FunnelIcon className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  className="btn-primary shrink-0 px-3"
                  onClick={() => {
                    setFeedback(null);
                    setFormState({ mode: 'create' });
                  }}
                  disabled={activeCards.length === 0}
                >
                  <PlusIcon />
                  항목 추가
                  </button>
                </div>
                {filterActive ? (
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                      {activeFilterText}
                    </p>
                    <button
                      type="button"
                      className="btn-ghost -my-2 shrink-0 px-2 text-xs text-indigo-700 dark:text-indigo-300"
                      onClick={clearFilter}
                    >
                      필터 해제
                    </button>
                  </div>
                ) : null}
                <p className="mt-1 text-sm font-semibold" role="status">
                  조회 결과 <span className="tabular font-bold">{visibleItems.length}건</span>
                  {' / '}합계{' '}
                  <span className="tabular font-bold">
                    {filterResultSum.ok ? formatWon(filterResultSum.value) : '계산 불가'}
                  </span>
                </p>
              </div>

              {filterOpen ? (
                <section aria-labelledby="recurring-filter-heading" className="panel">
                  <div className="flex items-center justify-between gap-2">
                    <h3 id="recurring-filter-heading" className="text-sm font-bold">
                      필터
                    </h3>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        className="btn-secondary min-h-11 px-3 text-xs"
                        onClick={clearFilter}
                      >
                        초기화
                      </button>
                      <button
                        type="button"
                        className="btn-ghost min-h-11 px-2 text-xs"
                        onClick={() => setFilterOpen(false)}
                      >
                        <ChevronUpIcon className="h-4 w-4" />
                        접기
                      </button>
                    </div>
                  </div>
                  <label htmlFor="recurring-card-filter" className="label mt-3 block">
                    카드
                  </label>
                  <select
                    id="recurring-card-filter"
                    className="field-input mt-1 min-h-11"
                    value={cardFilter ?? ''}
                    onChange={(event) => handleCardFilterChange(event.target.value)}
                  >
                    <option value="">전체 카드</option>
                    {filterCardOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                  <span id="recurring-status-filter-label" className="label mt-3 block">
                    완료 상태
                  </span>
                  <div
                    role="group"
                    aria-labelledby="recurring-status-filter-label"
                    className="mt-1 grid grid-cols-3 gap-1.5"
                  >
                    {(
                      [
                        { value: 'all', label: '전체' },
                        { value: 'incomplete', label: '미완료' },
                        { value: 'completed', label: '완료' },
                      ] as const
                    ).map((option) => {
                      const selected = statusFilter === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          className={`min-h-11 px-2 text-xs ${selected ? 'btn-primary' : 'btn-secondary'}`}
                          aria-pressed={selected}
                          onClick={() => handleStatusFilterChange(option.value)}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {activeCards.length === 0 ? (
                <p className="hint">
                  활성 카드가 없어 정기 결제 항목을 추가할 수 없습니다. 먼저 카드를 등록해 주세요.
                </p>
              ) : null}

              {visibleItems.length === 0 ? (
                <div className="panel text-center">
                  <p className="text-sm font-semibold">
                    {filterActive
                      ? '조건에 맞는 정기 결제 항목이 없습니다'
                      : '등록된 정기 결제 항목이 없습니다'}
                  </p>
                  <p className="hint mt-1">
                    {filterActive
                      ? '필터를 해제하면 전체 목록을 볼 수 있습니다.'
                      : '매달 반복되는 카드 결제를 항목으로 등록하면 이 달의 완료 여부를 관리할 수 있습니다.'}
                  </p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {visibleItems.map((item, index) => {
                    const completion = completionByItem.get(item.id);
                    const itemCard = cardById.get(item.cardId);
                    const cardUnavailable = !itemCard || itemCard.archivedAt !== null;
                    const inMonth = snapshotByCardId.has(item.cardId);
                    const canComplete = !completion && !cardUnavailable && inMonth;
                    const blockedReason = completion
                      ? null
                      : cardUnavailable
                        ? '삭제되었거나 보관된 카드는 완료 처리할 수 없습니다.'
                        : !inMonth
                          ? '이 달에 등록되지 않은 카드입니다.'
                          : null;
                    const displayCardName = completion
                      ? completion.cardName
                      : (itemCard?.name ?? '알 수 없는 카드');
                    const displayItemName = completion ? completion.itemName : item.name;
                    const displayAmount = completion ? completion.amount : item.amount;
                    const changedFromSnapshot =
                      completion !== undefined &&
                      (item.name !== completion.itemName ||
                        (itemCard?.name ?? '') !== completion.cardName ||
                        item.amount !== completion.plannedAmount ||
                        item.cardId !== completion.cardId);

                    return (
                      <li key={item.id} className="panel">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="badge bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                {displayCardName}
                              </span>
                              {completion ? (
                                <span className="badge bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                                  완료
                                </span>
                              ) : (
                                <span className="badge bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                  미완료
                                </span>
                              )}
                              {!completion && cardUnavailable ? (
                                <span className="badge bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300">
                                  카드 삭제됨
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-1 break-words text-base font-bold">{displayItemName}</p>
                            <p className="tabular mt-0.5 text-lg font-bold">
                              {formatWon(displayAmount)}
                            </p>
                            {completion && completion.amount !== completion.plannedAmount ? (
                              <p className="hint">
                                예정 금액 {formatWon(completion.plannedAmount)} · 실제 결제금액 기준
                              </p>
                            ) : null}
                            {completion && changedFromSnapshot ? (
                              <p className="hint">
                                현재 항목 정보: {itemCard?.name ?? '알 수 없는 카드'} · {item.name}{' '}
                                · {formatWon(item.amount)}
                              </p>
                            ) : null}
                            {completion ? (
                              <p className="hint">완료 {formatSeoulDateTime(completion.completedAt)}</p>
                            ) : null}
                            {blockedReason ? (
                              <p className="hint mt-1 text-rose-600 dark:text-rose-400">
                                {blockedReason}
                              </p>
                            ) : null}
                          </div>
                          {!filterActive ? (
                            <div className="flex shrink-0 flex-col gap-1">
                              <button
                                type="button"
                                className="btn-ghost min-h-11 min-w-11 px-2"
                                aria-label={`${item.name} 위로 이동`}
                                disabled={index === 0}
                                onClick={() => void handleMove(item.id, 'up')}
                              >
                                <ChevronUpIcon />
                              </button>
                              <button
                                type="button"
                                className="btn-ghost min-h-11 min-w-11 px-2"
                                aria-label={`${item.name} 아래로 이동`}
                                disabled={index === visibleItems.length - 1}
                                onClick={() => void handleMove(item.id, 'down')}
                              >
                                <ChevronDownIcon />
                              </button>
                            </div>
                          ) : null}
                        </div>

                        <div className="mt-3 flex flex-wrap gap-2">
                          {completion ? (
                            <button
                              type="button"
                              className="btn-secondary min-h-11 flex-1 px-2 text-xs text-rose-600 dark:text-rose-400"
                              aria-label={`${displayItemName} 완료 취소`}
                              onClick={() => setPendingCancel(completion)}
                            >
                              완료 취소
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-primary min-h-11 flex-1 px-2 text-xs"
                              aria-label={`${item.name} 완료`}
                              disabled={!canComplete}
                              onClick={() => {
                                setFeedback(null);
                                setCompletingItem(item);
                              }}
                            >
                              완료
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-secondary min-h-11 px-2 text-xs"
                            aria-label={`${item.name} 수정`}
                            onClick={() => {
                              setFeedback(null);
                              setFormState({ mode: 'edit', item });
                            }}
                          >
                            <PencilIcon className="h-4 w-4" />
                            수정
                          </button>
                          <button
                            type="button"
                            className="btn-secondary min-h-11 px-2 text-xs text-rose-600 dark:text-rose-400"
                            aria-label={`${item.name} 삭제`}
                            onClick={() => {
                              setFeedback(null);
                              setPendingDelete(item);
                            }}
                          >
                            <TrashIcon className="h-4 w-4" />
                            삭제
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {!filterActive && orphanCompletions.length > 0 ? (
              <section aria-labelledby="orphan-completions-heading" className="panel">
                <h2 id="orphan-completions-heading" className="text-sm font-bold">
                  삭제된 항목의 완료 이력
                </h2>
                <p className="hint mt-1">
                  항목을 삭제해도 완료 이력과 연결된 사용 내역은 보존됩니다. 필요하면 완료를
                  취소할 수 있습니다.
                </p>
                <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                  {orphanCompletions.map((completion) => (
                    <li
                      key={`${completion.month}-${completion.itemId}`}
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="badge bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {completion.cardName}
                          </span>
                          <span className="badge bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                            완료
                          </span>
                          <span className="badge bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                            삭제된 항목
                          </span>
                        </div>
                        <p className="mt-1 break-words text-sm font-bold">
                          {completion.itemName}
                        </p>
                        <p className="tabular font-semibold">{formatWon(completion.amount)}</p>
                        {completion.amount !== completion.plannedAmount ? (
                          <p className="hint">예정 금액 {formatWon(completion.plannedAmount)}</p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        className="btn-secondary min-h-11 shrink-0 px-2 text-xs text-rose-600 dark:text-rose-400"
                        aria-label={`${completion.itemName} 완료 취소`}
                        onClick={() => setPendingCancel(completion)}
                      >
                        완료 취소
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : month && !loadError ? (
          <p role="status" className="py-10 text-center text-sm text-slate-500">
            불러오는 중...
          </p>
        ) : null}
      </main>

      <RecurringItemDialog
        open={formState !== null}
        mode={formState?.mode ?? 'create'}
        initialItem={formState?.mode === 'edit' ? formState.item : null}
        activeCards={activeCards}
        onClose={() => setFormState(null)}
        onSubmit={handleItemSubmit}
      />

      <RecurringCompleteDialog
        item={completingItem}
        month={month ?? ''}
        cardName={completingCardName}
        onClose={() => setCompletingItem(null)}
        onConfirm={handleCompleteConfirm}
      />

      <ConfirmDialog
        open={pendingCancel !== null}
        title="정기 결제 완료를 취소할까요?"
        description={
          pendingCancel
            ? `${monthLabel(pendingCancel.month)} ${pendingCancel.cardName} · ${pendingCancel.itemName} 완료 기록을 취소할까요?\n연결된 사용 내역 ${formatWon(pendingCancel.amount)}을 삭제하고 카드 실적에서 차감합니다.\n완료 이력은 삭제되며 다른 사용 내역은 유지됩니다.`
            : ''
        }
        confirmLabel="완료 취소"
        tone="danger"
        busy={cancelling}
        onConfirm={() => void handleCancelCompletion()}
        onCancel={() => setPendingCancel(null)}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        title="정기 결제 항목 삭제"
        description={
          pendingDelete
            ? `${pendingDelete.name} 항목을 삭제할까요?\n항목은 모든 달의 목록에서 사라지지만 과거 완료 이력과 카드 사용 내역은 그대로 보존됩니다.${
                deleteCompletion
                  ? `\n${monthLabel(deleteCompletion.month)} 완료 이력은 '삭제된 항목의 완료 이력'에 남습니다.`
                  : ''
              }`
            : ''
        }
        confirmLabel="삭제"
        tone="danger"
        busy={deleting}
        onConfirm={() => void handleDeleteItem()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
