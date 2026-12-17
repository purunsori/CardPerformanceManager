import { Link, useNavigate } from 'react-router-dom';
import type { CardSummary } from '../domain/calculations';
import { progressPercent } from '../domain/calculations';
import { formatWon } from '../domain/money';
import { CATEGORY_LABELS } from '../domain/types';
import { archivedCardNotice, CATEGORY_THEME, COMPLETED_BADGE } from '../lib/categoryTheme';
import { CheckCircleIcon, ChevronRightIcon, InfoCircleIcon } from './Icons';
import { ProgressBar } from './ProgressBar';

export function CardTile({ card, month }: { card: CardSummary; month: string }) {
  const navigate = useNavigate();
  const theme = CATEGORY_THEME[card.category];
  const archivedNotice = card.archived ? archivedCardNotice(month, card.archivedAt) : null;
  const scheduledState =
    card.scheduledAmount <= 0
      ? null
      : card.completed
        ? 'completed'
        : card.scheduledAmount < card.balance
          ? 'short'
          : 'enough';
  const scheduledClass =
    scheduledState === 'short'
      ? 'text-red-700 dark:text-red-300'
      : scheduledState === 'enough'
        ? 'text-green-800 dark:text-green-300'
        : 'text-slate-600 dark:text-slate-300';

  const saveMainScroll = () => {
    try {
      window.sessionStorage.setItem(`cpm.main-scroll:${month}`, String(window.scrollY));
    } catch {
      // 저장소를 사용할 수 없으면 스크롤 복원만 생략한다.
    }
  };

  const goToRecurring = () => {
    saveMainScroll();
    navigate(`/recurring?month=${month}&cardId=${card.cardId}&status=incomplete`);
  };

  return (
    <Link
      to={`/cards/${card.cardId}?month=${month}`}
      className={`panel block transition-shadow hover:shadow-md active:shadow-sm ${theme.card}`}
      aria-label={`${card.name} 상세 보기`}
      onClick={saveMainScroll}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-lg font-bold">{card.name}</h3>
        <ChevronRightIcon className="mt-1 h-5 w-5 shrink-0 text-slate-600 dark:text-slate-300" />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span className={`badge px-1.5 ${theme.badge}`}>{CATEGORY_LABELS[card.category]} 카드</span>
        <p className="hint">할인율 {card.rate}% · 내역 {card.entryCount}건</p>
        {scheduledState ? (
          <span
            role="link"
            tabIndex={0}
            className={`-my-2.5 ml-auto inline-flex min-h-11 cursor-pointer items-center gap-1 whitespace-nowrap px-1 text-xs font-bold ${scheduledClass}`}
            aria-label={`${card.name} 미완료 정기 결제 예정 ${formatWon(card.scheduledAmount)} 보기`}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              goToRecurring();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                goToRecurring();
              }
            }}
          >
            {scheduledState === 'short' ? (
              <InfoCircleIcon className="h-4 w-4 shrink-0" />
            ) : scheduledState === 'enough' ? (
              <CheckCircleIcon className="h-4 w-4 shrink-0" />
            ) : null}
            예정 {formatWon(card.scheduledAmount)}
          </span>
        ) : null}
        {archivedNotice ? (
          <span className="badge bg-white/80 text-slate-800 dark:bg-slate-950/70 dark:text-slate-100">
            {archivedNotice}
          </span>
        ) : null}
        {card.completed ? (
          <span className={`badge py-0 ${COMPLETED_BADGE}`}>완료</span>
        ) : null}
      </div>

      <dl className="metric-grid mt-3 gap-2 text-sm">
        <div>
          <dt className="hint">목표</dt>
          <dd className="tabular font-semibold">{formatWon(card.target)}</dd>
        </div>
        <div>
          <dt className="hint">누적</dt>
          <dd className="tabular text-base font-bold text-indigo-800 dark:text-indigo-200">
            {formatWon(card.cumulative)}
          </dd>
        </div>
        <div>
          <dt className="hint">잔액</dt>
          <dd className="tabular text-base font-bold text-emerald-800 dark:text-emerald-200">
            {formatWon(card.balance)}
          </dd>
        </div>
      </dl>

      <div className="mt-3 flex items-center gap-3">
        <ProgressBar
          value={card.progress}
          label={`${card.name} 달성률`}
          className="mt-0 flex-1"
          barClassName={theme.progress}
          completed={card.completed}
        />
        <span className="tabular shrink-0 text-right text-xs font-semibold">
          {progressPercent(card.progress)}%
        </span>
      </div>
    </Link>
  );
}
