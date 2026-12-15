import { Fragment, useEffect, useRef, useState } from 'react';
import { ErrorBanner } from '../components/Banners';
import { ScreenHeader } from '../components/ScreenHeader';
import { SkipLink } from '../components/SkipLink';
import { readDinnerSettings, saveDinnerChanges } from '../db/dinnerRepo';
import {
  DINNER_GROUPS,
  EMPTY_DINNER_COUNTS,
  dinnerReportLines,
  parseDinnerNumber,
  type DinnerSettings,
} from '../domain/dinnerCalculator';
import { toErrorMessage } from '../domain/errors';

const DINNER_AMOUNTS = [
  { field: 'mealPrice', label: '1인당 저녁식대' },
  { field: 'teamFund', label: '팀비' },
] as const;

export function DinnerCalculatorScreen() {
  const [settings, setSettings] = useState<DinnerSettings | null>(null);
  const [loadAttempt, retryLoad] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [invalidField, setInvalidField] = useState<keyof DinnerSettings | null>(null);
  const [copyStatus, setCopyStatus] = useState<'copied' | 'manual' | null>(null);
  const pendingChanges = useRef<Partial<DinnerSettings>>({});
  const saveAttempt = useRef(0);

  useEffect(() => {
    let cancelled = false;
    readDinnerSettings().then(
      (loaded) => {
        if (!cancelled) setSettings(loaded);
      },
      (error: unknown) => {
        if (!cancelled) setLoadError(toErrorMessage(error));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  const persist = async () => {
    const attempt = ++saveAttempt.current;
    setSaving(true);
    try {
      await saveDinnerChanges(pendingChanges.current);
      if (attempt === saveAttempt.current) {
        pendingChanges.current = {};
        setSaveError(null);
      }
    } catch (error) {
      if (attempt === saveAttempt.current) setSaveError(`입력값을 저장하지 못했습니다. ${toErrorMessage(error)}`);
    } finally {
      if (attempt === saveAttempt.current) setSaving(false);
    }
  };

  const update = (changes: Partial<DinnerSettings>) => {
    setSettings((current) => current && { ...current, ...changes });
    setInvalidField(null);
    setCopyStatus(null);
    pendingChanges.current = { ...pendingChanges.current, ...changes };
    void persist();
  };

  const numberInput = (field: keyof DinnerSettings, value: number) => (
    <input
      id={`dinner-${field}`}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className="field-input w-[clamp(6rem,31vw,8.5rem)] px-0.5 text-right tabular"
      value={String(value)}
      aria-invalid={invalidField === field}
      aria-describedby={invalidField === field ? 'dinner-input-error' : undefined}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        const next = parseDinnerNumber(event.currentTarget.value);
        if (next === null) setInvalidField(field);
        else update({ [field]: next });
      }}
    />
  );

  const result = settings && dinnerReportLines(settings);
  const report = result && [result.people, result.unit, '', result.total, result.amounts].join('\n');
  const copyReport = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('manual');
    }
  };

  return (
    <div className="app-shell pb-10">
      <SkipLink />
      <ScreenHeader title="팀 저녁식대 계산기" returnTo="/settings" />
      <main id="main" tabIndex={-1} className="flex-1 space-y-4 px-4 pt-4">
        {!settings && (loadError ? (
          <ErrorBanner message={loadError} onRetry={() => {
            setLoadError(null);
            retryLoad((attempt) => attempt + 1);
          }} />
        ) : <p role="status" className="hint">불러오는 중...</p>)}
        {settings && result && (
          <>
            {saveError && !saving && <ErrorBanner message={saveError} onRetry={() => void persist()} />}
            {invalidField && (
              <p id="dinner-input-error" role="alert" className="hint text-rose-700 dark:text-rose-400">
                0 이상 9,007,199,254,740,991 이하의 정수를 입력해 주세요.
              </p>
            )}
            <section className="panel" aria-labelledby="dinner-amounts">
              <div className="grid items-center gap-x-1 gap-y-2 [grid-template-columns:minmax(0,max-content)_clamp(6rem,31vw,8.5rem)_auto]">
                <div className="col-span-3 flex items-center justify-between gap-2">
                  <h2 id="dinner-amounts" className="text-sm font-bold">기본 금액</h2>
                  <p role="status" className="hint">
                    {saving ? '저장 중…' : saveError ? '저장 실패' : '입력값 자동 저장'}
                  </p>
                </div>
                {DINNER_AMOUNTS.map(({ field, label }) => (
                  <Fragment key={field}>
                    <label htmlFor={`dinner-${field}`} className="label break-words text-left">{label}</label>
                    {numberInput(field, settings[field])}
                    <span className="hint shrink-0">원</span>
                  </Fragment>
                ))}
              </div>
            </section>

            <section className="panel" aria-labelledby="dinner-counts">
              <div className="grid items-center gap-x-1 gap-y-2 [grid-template-columns:minmax(0,max-content)_auto_clamp(6rem,31vw,8.5rem)_auto]">
                <h2 id="dinner-counts" className="col-span-4 text-sm font-bold">구분별 인원</h2>
                {DINNER_GROUPS.map(({ field, label }) => {
                  const count = settings[field];
                  return (
                    <Fragment key={field}>
                      <label htmlFor={`dinner-${field}`} className="label break-words text-left">{label}</label>
                      <button
                        type="button"
                        className="btn-secondary min-h-11 min-w-11 shrink-0 px-2"
                        aria-label={`${label} 인원 줄이기`}
                        disabled={count === 0}
                        onClick={() => update({ [field]: count - 1 })}
                      >−</button>
                      {numberInput(field, count)}
                      <button
                        type="button"
                        className="btn-secondary min-h-11 min-w-11 shrink-0 px-2"
                        aria-label={`${label} 인원 늘리기`}
                        disabled={count === Number.MAX_SAFE_INTEGER}
                        onClick={() => update({ [field]: count + 1 })}
                      >+</button>
                    </Fragment>
                  );
                })}
                <button type="button" className="btn-secondary col-span-4 w-full" onClick={() => update(EMPTY_DINNER_COUNTS)}>
                  인원수 초기화
                </button>
              </div>
            </section>

            <section className="panel space-y-3" aria-labelledby="dinner-results">
              <div className="flex items-baseline justify-between gap-2">
                <h2 id="dinner-results" className="text-sm font-bold">계산 결과</h2>
                <p className="hint">{result.unit}</p>
              </div>
              <p className="tabular break-words text-sm font-semibold">{result.people}</p>
              <p className="tabular text-xl font-bold">{result.total}</p>
              <p className="tabular break-words text-sm">{result.amounts}</p>
              <button type="button" className="btn-primary w-full" onClick={() => void copyReport()}>
                보고용 텍스트 복사
              </button>
              {copyStatus === 'copied' && <p role="status" className="hint">보고용 텍스트를 복사했습니다.</p>}
              {copyStatus === 'manual' && (
                <>
                  <label htmlFor="dinner-copy-fallback" className="label">
                    자동 복사가 차단되었습니다. 아래 텍스트를 선택해 복사해 주세요.
                  </label>
                  <textarea
                    id="dinner-copy-fallback"
                    className="field-input text-sm"
                    rows={5}
                    readOnly
                    value={report ?? ''}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
