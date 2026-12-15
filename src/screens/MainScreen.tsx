import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../app/AppContext';
import { ErrorBanner, InfoBanner } from '../components/Banners';
import { CardTile } from '../components/CardTile';
import { GearIcon, MoonIcon, PlusIcon, SunIcon } from '../components/Icons';
import { SkipLink } from '../components/SkipLink';
import { CategorySummary, SummaryPanel } from '../components/Summaries';
import { isPastMonth, isValidMonthKey, monthLabel } from '../domain/month';
import { CATEGORY_LABELS } from '../domain/types';
import { useMonthView } from '../hooks/useMonthView';

/**
 * 메인 화면: 월 표시, 전체/분류별 집계, 카드 목록.
 * 요구사항에 따라 메인 화면에는 사용금액 입력 기능을 두지 않는다.
 */
export function MainScreen() {
  const {
    ready,
    bootError,
    retryBoot,
    activeMonth,
    refreshToken,
    bump,
    resolvedTheme,
    setTheme,
  } = useApp();
  const [searchParams] = useSearchParams();
  const requested = searchParams.get('month');
  const month = requested && isValidMonthKey(requested) ? requested : activeMonth;
  const { loading, data, error } = useMonthView(ready ? month : null, refreshToken);
  const readOnly = month !== null && (month !== activeMonth || isPastMonth(month));

  if (!ready) {
    return (
      <div className="app-shell">
        <main id="main" tabIndex={-1} className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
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

  return (
    <div className="app-shell pb-28">
      <SkipLink />
      <header className="pt-safe sticky top-0 z-20 border-b border-slate-200 bg-slate-100/95 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">카드 실적 관리</p>
            <h1 className="truncate text-2xl font-extrabold">{month ? monthLabel(month) : '불러오는 중'}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              className="btn-ghost"
              aria-label={resolvedTheme === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환'}
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            >
              {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
            </button>
            <Link to="/settings" className="btn-ghost" aria-label="설정">
              <GearIcon />
            </Link>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="flex-1 space-y-4 px-4 pt-4">
        {error ? <ErrorBanner message={error} onRetry={bump} /> : null}

        {loading && !data ? (
          <p role="status" className="py-10 text-center text-sm text-slate-500">
            불러오는 중...
          </p>
        ) : null}

        {data ? (
          <>
            {readOnly && month ? (
              <InfoBanner tone="warning">
                <p className="font-semibold">
                  {isPastMonth(month)
                    ? '지난 달 기록은 조회만 가능합니다.'
                    : '현재 작업 중인 월이 아닙니다. 조회만 가능합니다.'}
                </p>
                <Link to="/" className="mt-1 inline-flex min-h-11 items-center font-semibold underline">
                  현재 월로 돌아가기
                </Link>
              </InfoBanner>
            ) : null}

            <SummaryPanel totals={data.summary.overall} />

            <div className="grid grid-cols-2 gap-3">
              <CategorySummary label={CATEGORY_LABELS.required} totals={data.summary.required} />
              <CategorySummary label={CATEGORY_LABELS.optional} totals={data.summary.optional} />
            </div>

            <section aria-labelledby="cards-heading" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 id="cards-heading" className="text-sm font-bold">
                  카드별 실적
                </h2>
                <span className="hint">{data.summary.cards.length}장</span>
              </div>

              {data.summary.cards.length === 0 ? (
                <div className="panel text-center">
                  <p className="text-sm font-semibold">이 달에 표시할 카드가 없습니다</p>
                  <p className="hint mt-1">
                    카드를 추가하면 월 목표 실적과 사용금액을 카드별로 관리할 수 있습니다.
                  </p>
                  <Link to="/cards/new" className="btn-primary mt-4">
                    <PlusIcon />
                    카드 추가
                  </Link>
                </div>
              ) : (
                <ul className="space-y-3">
                  {data.summary.cards.map((card) => (
                    <li key={card.cardId}>
                      <CardTile card={card} month={data.month} />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <p className="hint pb-2 text-center">
              카드를 누르면 상세 화면에서 사용금액을 입력할 수 있습니다.
            </p>
          </>
        ) : null}
      </main>

      <div className="pb-safe fixed inset-x-0 bottom-0 z-20 mx-auto max-w-md border-t border-slate-200 bg-slate-100/95 px-4 pt-3 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <Link to="/cards/new" className="btn-primary w-full">
          <PlusIcon />
          카드 추가
        </Link>
      </div>
    </div>
  );
}
