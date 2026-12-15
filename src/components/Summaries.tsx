import { formatWon } from '../domain/money';
import { progressPercent, type Totals } from '../domain/calculations';
import { ProgressBar } from './ProgressBar';

export function SummaryPanel({ totals }: { totals: Totals }) {
  return (
    <section aria-label="전체 실적 요약" className="panel">
      <div className="grid grid-cols-3 gap-2 text-center">
        <div>
          <p className="hint">전체 목표</p>
          <p className="tabular mt-1 text-base font-bold">{formatWon(totals.target)}</p>
        </div>
        <div>
          <p className="hint">사용 금액</p>
          <p className="tabular mt-1 text-base font-bold text-indigo-600 dark:text-indigo-400">
            {formatWon(totals.used)}
          </p>
        </div>
        <div>
          <p className="hint">남은 잔액</p>
          <p className="tabular mt-1 text-base font-bold text-emerald-600 dark:text-emerald-400">
            {formatWon(totals.balance)}
          </p>
        </div>
      </div>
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

export function CategorySummary({ label, totals }: { label: string; totals: Totals }) {
  return (
    <section aria-label={`${label} 분류 요약`} className="panel p-3">
      <div className="flex items-center justify-between gap-1">
        <h3 className="text-sm font-bold">{label}</h3>
        <span className="badge bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          완료 {totals.completedCount}/{totals.cardCount}
        </span>
      </div>
      <dl className="mt-2 grid grid-cols-3 gap-1 text-xs">
        <div>
          <dt className="hint">목표</dt>
          <dd className="tabular font-semibold">{formatWon(totals.target)}</dd>
        </div>
        <div>
          <dt className="hint">누적</dt>
          <dd className="tabular font-semibold">{formatWon(totals.used)}</dd>
        </div>
        <div>
          <dt className="hint">잔액</dt>
          <dd className="tabular font-semibold">{formatWon(totals.balance)}</dd>
        </div>
      </dl>
    </section>
  );
}
