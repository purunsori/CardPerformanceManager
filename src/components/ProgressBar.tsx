import { progressPercent } from '../domain/calculations';

interface ProgressBarProps {
  value: number;
  label: string;
  className?: string;
}

export function ProgressBar({ value, label, className }: ProgressBarProps) {
  const percent = progressPercent(value);
  const tone = percent >= 100 ? 'bg-emerald-500' : 'bg-indigo-500';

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
