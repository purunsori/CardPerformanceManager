import type { CSSProperties } from 'react';
import { formatNumber, formatWon } from '../domain/money';
import { progressPercent, type Totals } from '../domain/calculations';
import type { Category } from '../domain/types';
import { CATEGORY_LABELS } from '../domain/types';
import { CATEGORY_THEME, COMPLETED_BADGE } from '../lib/categoryTheme';
import { ProgressBar } from './ProgressBar';

export function SummaryPanel({ totals }: { totals: Totals }) {
  const target = formatNumber(totals.target);
  const used = formatNumber(totals.used);
  const balance = formatNumber(totals.balance);
  const amountLength = Math.max(target.length, used.length, balance.length);

  return (
    <section aria-label="전체 실적 요약" className="panel">
      <p id="overall-summary-unit" className="hint mb-2 text-right">단위: 원</p>
      <dl
        aria-describedby="overall-summary-unit"
        className="summary-amounts"
        style={{ '--summary-amount-length': amountLength } as CSSProperties}
      >
        <div>
          <dt className="hint">전체 목표</dt>
          <dd>{target}</dd>
        </div>
        <div>
          <dt className="hint">사용 금액</dt>
          <dd className="text-indigo-600 dark:text-indigo-400">{used}</dd>
        </div>
        <div>
          <dt className="hint">남은 잔액</dt>
          <dd className="text-emerald-800 dark:text-emerald-200">{balance}</dd>
        </div>
      </dl>
      <div className="mt-4 flex items-center justify-between text-xs">
        <span className="hint">달성률 {progressPercent(totals.progress)}%</span>
        <span className="hint">
          완료 <strong className="text-slate-700 dark:text-slate-200">{totals.completedCount}</strong>/
          {totals.cardCount}장
        </span>
      </div>
      <ProgressBar value={totals.progress} label="전체 달성률" />
    </section>
  );
}

export function CategorySummary({ category, totals }: { category: Category; totals: Totals }) {
  const theme = CATEGORY_THEME[category];
  const allCompleted = totals.cardCount > 0 && totals.completedCount === totals.cardCount;

  return (
    <section
      aria-label={`${CATEGORY_LABELS[category]} 분류 요약`}
      className={`panel p-3 ${theme.card}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className={`text-sm font-bold ${theme.label}`}>{CATEGORY_LABELS[category]} 카드</h3>
        <span className={`badge ${allCompleted ? COMPLETED_BADGE : theme.badge}`}>
          완료 {totals.completedCount}/{totals.cardCount}
        </span>
      </div>
      <dl className="mt-2 space-y-1 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <dt className="hint">목표</dt>
          <dd className="tabular font-semibold">{formatWon(totals.target)}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <dt className="hint">누적</dt>
          <dd className="tabular font-semibold">{formatWon(totals.used)}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <dt className="hint">잔액</dt>
          <dd className="tabular font-semibold">{formatWon(totals.balance)}</dd>
        </div>
      </dl>
    </section>
  );
}
