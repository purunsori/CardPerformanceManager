import { progressPercent } from '../domain/calculations';

interface ProgressBarProps {
  value: number;
  label: string;
  className?: string;
  /** 카드 분류 색상. 지정하면 완료 여부와 관계없이 해당 색상을 유지한다. */
  barClassName?: string;
}

export function ProgressBar({ value, label, className, barClassName }: ProgressBarProps) {
  const percent = progressPercent(value);
  const tone = barClassName ?? (percent >= 100 ? 'bg-emerald-500' : 'bg-indigo-500');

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
