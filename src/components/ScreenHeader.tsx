import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeftIcon } from './Icons';

export function BackButton({ fallbackTo = '/' }: { fallbackTo?: string }) {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <button
      type="button"
      className="btn-ghost"
      aria-label="뒤로 가기"
      onClick={() => {
        if (location.key !== 'default') navigate(-1);
        else navigate(fallbackTo);
      }}
    >
      <ChevronLeftIcon className="h-6 w-6" />
    </button>
  );
}

interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  fallbackTo?: string;
  action?: ReactNode;
}

export function ScreenHeader({ title, subtitle, fallbackTo = '/', action }: ScreenHeaderProps) {
  return (
    <header className="pt-safe sticky top-0 z-20 border-b border-slate-200 bg-slate-100/95 px-2 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
      <div className="flex items-center gap-1">
        <BackButton fallbackTo={fallbackTo} />
        <div className="min-w-0 flex-1 px-1">
          <h1 className="truncate text-lg font-bold">{title}</h1>
          {subtitle ? <p className="truncate text-xs text-slate-500 dark:text-slate-400">{subtitle}</p> : null}
        </div>
        {action}
      </div>
    </header>
  );
}
