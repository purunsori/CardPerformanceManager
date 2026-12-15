import type { ReactNode } from 'react';

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
    >
      <p className="font-semibold">오류가 발생했습니다</p>
      <p className="mt-1 whitespace-pre-line">{message}</p>
      {onRetry ? (
        <button type="button" className="btn-secondary mt-2 w-full" onClick={onRetry}>
          다시 시도
        </button>
      ) : null}
    </div>
  );
}

export function InfoBanner({
  children,
  tone = 'info',
}: {
  children: ReactNode;
  tone?: 'info' | 'warning' | 'success' | 'error';
}) {
  const palette = {
    info: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200',
    warning:
      'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100',
    success:
      'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-100',
    error:
      'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200',
  } as const;

  return <div className={`rounded-xl border p-3 text-sm ${palette[tone]}`}>{children}</div>;
}
