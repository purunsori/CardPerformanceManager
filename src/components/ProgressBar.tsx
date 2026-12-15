import { progressPercent } from '../domain/calculations';

interface ProgressBarProps {
  value: number;
  label: string;
  className?: string;
  /** 미완료 상태의 채움색 */
  barClassName?: string;
  completed?: boolean;
}

export function ProgressBar({ value, label, className, barClassName, completed = value >= 100 }: ProgressBarProps) {
  const percent = progressPercent(value);
  const tone = completed ? 'bg-emerald-700 dark:bg-emerald-300' : (barClassName ?? 'bg-indigo-500');

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={`mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800 ${className ?? ''}`}
    >
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${percent}%` }} />
    </div>
  );
}
