import { Link } from 'react-router-dom';
import type { CardSummary } from '../domain/calculations';
import { progressPercent } from '../domain/calculations';
import { formatWon } from '../domain/money';
import { CATEGORY_LABELS } from '../domain/types';
import { CATEGORY_THEME } from '../lib/categoryTheme';
import { ChevronRightIcon } from './Icons';
import { ProgressBar } from './ProgressBar';

export function CardTile({ card, month }: { card: CardSummary; month: string }) {
  const theme = CATEGORY_THEME[card.category];

  return (
    <Link
      to={`/cards/${card.cardId}?month=${month}`}
      className={`panel block transition-colors ${theme.card} ${theme.interactive}`}
      aria-label={`${card.name} 상세 보기`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 text-lg font-bold">{card.name}</h3>
            {card.completed ? (
              <span className="badge bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                완료
              </span>
            ) : null}
          </div>
          <p className="hint mt-1">
            <span className={`font-semibold ${theme.label}`}>{CATEGORY_LABELS[card.category]}</span>
            {' · '}할인율 {card.rate}% · 내역 {card.entryCount}건
          </p>
        </div>
        <ChevronRightIcon className="mt-1 h-5 w-5 shrink-0 text-slate-400" />
      </div>

      <dl className="metric-grid mt-3 gap-2 text-sm">
        <div>
          <dt className="hint">목표</dt>
          <dd className="tabular font-semibold">{formatWon(card.target)}</dd>
        </div>
        <div>
          <dt className="hint">누적</dt>
          <dd className="tabular text-base font-bold text-indigo-600 dark:text-indigo-400">
            {formatWon(card.cumulative)}
          </dd>
        </div>
        <div>
          <dt className="hint">잔액</dt>
          <dd className="tabular text-base font-bold text-emerald-600 dark:text-emerald-400">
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
        />
        <span className="tabular shrink-0 text-right text-xs font-semibold">
          {progressPercent(card.progress)}%
        </span>
      </div>
    </Link>
  );
}
