import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useApp } from '../app/AppContext';
import { AmountPad } from '../components/AmountPad';
import { ErrorBanner, InfoBanner } from '../components/Banners';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EntryEditDialog } from '../components/EntryEditDialog';
import { PencilIcon, TrashIcon } from '../components/Icons';
import { ProgressBar } from '../components/ProgressBar';
import { ScreenHeader } from '../components/ScreenHeader';
import { SkipLink } from '../components/SkipLink';
import { addEntry, deleteEntry, updateEntry } from '../db/entriesRepo';
import { progressPercent } from '../domain/calculations';
import { AppError, toErrorMessage } from '../domain/errors';
import { formatWon } from '../domain/money';
import { formatSeoulDateTime, isPastMonth, isValidMonthKey, monthLabel } from '../domain/month';
import type { EntryRecord } from '../domain/types';
import { CATEGORY_LABELS } from '../domain/types';
import { useMonthView } from '../hooks/useMonthView';

/** 개별 카드 상세: 사용금액 입력/수정/삭제와 내역 관리. */
export function CardDetailScreen() {
  const { cardId = '' } = useParams<{ cardId: string }>();
  const { ready, bootError, retryBoot, activeMonth, refreshToken, bump } = useApp();
  const [searchParams] = useSearchParams();
  const requested = searchParams.get('month');
  const month = requested && isValidMonthKey(requested) ? requested : activeMonth;
  const { loading, data, error } = useMonthView(ready ? month : null, refreshToken);

  const [pendingDelete, setPendingDelete] = useState<EntryRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editingEntry, setEditingEntry] = useState<EntryRecord | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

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

  const card = data?.summary.cards.find((item) => item.cardId === cardId);
  const entries = data ? data.entries.filter((entry) => entry.cardId === cardId) : [];
  const canEdit = month !== null && month === activeMonth && !isPastMonth(month);
  const monthQuery = month ? `?month=${month}` : '';

  const handleAdd = async (amount: number) => {
    if (!month) throw new AppError('INVALID_MONTH', '월 정보를 찾을 수 없습니다.');
    await addEntry({ month, cardId, amount });
    setFeedback(null);
    bump();
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteEntry(pendingDelete.id);
      setPendingDelete(null);
      setFeedback({ tone: 'success', text: '사용 내역을 삭제했습니다.' });
      bump();
    } catch (deleteError) {
      setPendingDelete(null);
      setFeedback({ tone: 'error', text: toErrorMessage(deleteError) });
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveEntry = async (entryId: string, amount: number) => {
    await updateEntry(entryId, amount);
    setEditingEntry(null);
    setFeedback({ tone: 'success', text: `사용금액을 ${formatWon(amount)}으로 수정했습니다.` });
    bump();
  };

  return (
    <div className="app-shell pb-8">
      <SkipLink />
      <ScreenHeader
        title={card?.name ?? '카드 상세'}
        subtitle={month ? monthLabel(month) : undefined}
        fallbackTo="/"
        action={
          canEdit && card ? (
            <Link
              to={`/cards/${cardId}/edit${monthQuery}`}
              className="btn-ghost"
              aria-label="카드 설정 수정"
            >
              <PencilIcon />
            </Link>
          ) : undefined
        }
      />

      <main id="main" tabIndex={-1} className="flex-1 space-y-4 px-4 pt-4">
        {error ? <ErrorBanner message={error} onRetry={bump} /> : null}

        {loading && !data ? (
          <p role="status" className="py-10 text-center text-sm text-slate-500">
            불러오는 중...
          </p>
        ) : null}

        {data && !card ? (
          <div className="panel text-center">
            <p className="text-sm font-semibold">이 달에는 이 카드가 없습니다.</p>
            <p className="hint mt-1">카드가 삭제되었거나, 이 달에 등록되지 않은 카드입니다.</p>
            <Link to="/" className="btn-secondary mt-4">
              메인으로
            </Link>
          </div>
        ) : null}

        {card ? (
          <>
            {!canEdit ? (
              <InfoBanner tone="warning">
                <p className="font-semibold">
                  {month && isPastMonth(month)
                    ? '지난 달 기록은 조회만 가능합니다.'
                    : '현재 작업 중인 월에서만 입력할 수 있습니다.'}
                </p>
                <p className="mt-1">금액 입력과 내역 수정/삭제가 비활성화됩니다.</p>
              </InfoBanner>
            ) : null}

            <section aria-label="카드 실적 요약" className="panel">
              <div className="flex flex-wrap items-center gap-2">
                <span className="badge bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                  {CATEGORY_LABELS[card.category]}
                </span>
                <span className="badge bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  할인율 {card.rate}%
                </span>
                {card.completed ? (
                  <span className="badge bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                    목표 달성
                  </span>
                ) : null}
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950/60">
                  <dt className="hint">월 목표</dt>
                  <dd className="tabular mt-1 text-lg font-bold">{formatWon(card.target)}</dd>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950/60">
                  <dt className="hint">누적 사용</dt>
                  <dd className="tabular mt-1 text-lg font-bold text-indigo-600 dark:text-indigo-400">
                    {formatWon(card.cumulative)}
                  </dd>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950/60">
                  <dt className="hint">남은 잔액</dt>
                  <dd className="tabular mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    {formatWon(card.balance)}
                  </dd>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950/60">
                  <dt className="hint">달성률</dt>
                  <dd className="tabular mt-1 text-lg font-bold">{progressPercent(card.progress)}%</dd>
                </div>
              </dl>

              <ProgressBar value={card.progress} label={`${card.name} 달성률`} />
              {card.excess > 0 ? (
                <p className="hint mt-2">목표를 {formatWon(card.excess)} 초과했습니다.</p>
              ) : null}
            </section>

            {canEdit ? <AmountPad onAdd={handleAdd} /> : null}

            {feedback ? (
              <p
                role={feedback.tone === 'error' ? 'alert' : 'status'}
                className={
                  feedback.tone === 'error'
                    ? 'text-sm font-semibold text-rose-600 dark:text-rose-400'
                    : 'text-sm font-semibold text-emerald-600 dark:text-emerald-400'
                }
              >
                {feedback.text}
              </p>
            ) : null}

            <section aria-labelledby="entries-heading" className="panel">
              <div className="flex items-center justify-between">
                <h2 id="entries-heading" className="text-sm font-bold">
                  사용 내역
                </h2>
                <span className="hint">{entries.length}건</span>
              </div>

              {entries.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                  아직 입력된 사용금액이 없습니다.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                  {entries.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <p className="tabular font-semibold">{formatWon(entry.amount)}</p>
                        <p className="hint">
                          {formatSeoulDateTime(entry.createdAt)}
                          {entry.updatedAt !== entry.createdAt ? ' · 수정됨' : ''}
                        </p>
                      </div>
                      {canEdit ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            className="btn-ghost min-h-11 px-2 text-xs"
                            aria-label={`${formatWon(entry.amount)} 내역 수정`}
                            onClick={() => setEditingEntry(entry)}
                          >
                            <PencilIcon className="h-4 w-4" />
                            수정
                          </button>
                          <button
                            type="button"
                            className="btn-ghost min-h-11 px-2 text-xs text-rose-600 dark:text-rose-400"
                            aria-label={`${formatWon(entry.amount)} 내역 삭제`}
                            onClick={() => setPendingDelete(entry)}
                          >
                            <TrashIcon className="h-4 w-4" />
                            삭제
                          </button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </main>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="사용 내역 삭제"
        description={
          pendingDelete
            ? `${formatWon(pendingDelete.amount)} 내역을 삭제할까요?\n삭제하면 누적 금액에서 차감됩니다.`
            : ''
        }
        confirmLabel="삭제"
        tone="danger"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setPendingDelete(null)}
      />

      <EntryEditDialog
        entry={editingEntry}
        onClose={() => setEditingEntry(null)}
        onSave={handleSaveEntry}
      />
    </div>
  );
}
