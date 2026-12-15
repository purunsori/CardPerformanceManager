import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApp } from '../app/AppContext';
import { ErrorBanner, InfoBanner } from '../components/Banners';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ScreenHeader } from '../components/ScreenHeader';
import { SkipLink } from '../components/SkipLink';
import { archiveCard, createCard, getCard, updateCard } from '../db/cardsRepo';
import type { CardFieldErrors } from '../domain/card';
import { toErrorMessage } from '../domain/errors';
import {
  formatWon,
  MAX_RATE,
  parseCardName,
  parseMoneyInput,
  parseRateInput,
  RATE_STEP,
  RATE_VALIDATION_MESSAGE,
  type ParseResult,
} from '../domain/money';
import type { Category } from '../domain/types';
import { CATEGORIES, CATEGORY_LABELS } from '../domain/types';

/** 카드 등록/수정 화면. 사용금액은 이 화면이 아니라 카드 상세에서 입력한다. */
export function CardFormScreen({ mode }: { mode: 'create' | 'edit' }) {
  const { cardId = '' } = useParams<{ cardId: string }>();
  const navigate = useNavigate();
  const { bump } = useApp();

  const [name, setName] = useState('');
  const [initialRate, setInitialRate] = useState('');
  const [target, setTarget] = useState('');
  const [category, setCategory] = useState<Category>('required');
  const [errors, setErrors] = useState<CardFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(mode === 'edit');
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const savingRef = useRef(false);
  const rateInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode !== 'edit') return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const card = await getCard(cardId);
        if (cancelled) return;
        if (!card || card.archivedAt !== null) {
          setNotFound(true);
          setLoading(false);
          return;
        }
        setName(card.name);
        setInitialRate(String(card.rate));
        setTarget(String(card.target));
        setCategory(card.category);
        setLoading(false);
      } catch (loadError) {
        if (!cancelled) {
          setFormError(toErrorMessage(loadError));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, cardId]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingRef.current) return;

    const nameResult = parseCardName(name);
    const rateInput = rateInputRef.current;
    const rateResult: ParseResult = rateInput?.validity.badInput
      ? { ok: false, error: RATE_VALIDATION_MESSAGE }
      : parseRateInput(rateInput?.value ?? '');
    const targetResult = parseMoneyInput(target);
    const nextErrors: CardFieldErrors = {};
    if (!nameResult.ok) nextErrors.name = nameResult.error;
    if (!rateResult.ok) nextErrors.rate = rateResult.error;
    if (!targetResult.ok) nextErrors.target = targetResult.error;
    setErrors(nextErrors);
    if (!nameResult.ok || !rateResult.ok || !targetResult.ok) return;

    savingRef.current = true;
    setSaving(true);
    setFormError(null);
    try {
      const input = {
        name: nameResult.value,
        rate: rateResult.value,
        target: targetResult.value,
        category,
      };
      if (mode === 'create') {
        const card = await createCard(input);
        bump();
        navigate(`/cards/${card.id}`, { replace: true });
      } else {
        await updateCard(cardId, input);
        bump();
        navigate(`/cards/${cardId}`, { replace: true });
      }
    } catch (saveError) {
      setFormError(toErrorMessage(saveError));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    setArchiving(true);
    try {
      await archiveCard(cardId);
      bump();
      navigate('/', { replace: true });
    } catch (archiveError) {
      setConfirmArchive(false);
      setFormError(toErrorMessage(archiveError));
    } finally {
      setArchiving(false);
    }
  };

  const targetPreview = parseMoneyInput(target);

  return (
    <div className="app-shell pb-8">
      <SkipLink />
      <ScreenHeader
        title={mode === 'create' ? '카드 추가' : '카드 설정'}
        subtitle={mode === 'create' ? '월 목표 실적을 설정합니다' : '이번 달과 이후 달에 적용됩니다'}
        fallbackTo="/"
      />

      <main id="main" tabIndex={-1} className="flex-1 space-y-4 px-4 pt-4">
        {formError ? <ErrorBanner message={formError} /> : null}

        {loading ? (
          <p role="status" className="py-10 text-center text-sm text-slate-500">
            불러오는 중...
          </p>
        ) : null}

        {notFound ? (
          <div className="panel text-center">
            <p className="text-sm font-semibold">카드를 찾을 수 없습니다.</p>
            <p className="hint mt-1">이미 삭제되었을 수 있습니다.</p>
            <Link to="/" className="btn-secondary mt-4">
              메인으로
            </Link>
          </div>
        ) : null}

        {!loading && !notFound ? (
          <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)} noValidate>
            <div className="panel space-y-4">
              <div>
                <label htmlFor="card-name" className="label">
                  카드 이름
                </label>
                <input
                  id="card-name"
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={30}
                  autoComplete="off"
                  placeholder="예: 신한 Deep Dream"
                  aria-invalid={errors.name ? true : undefined}
                  aria-describedby={errors.name ? 'card-name-error' : 'card-name-help'}
                  className="field-input mt-1"
                />
                <p id="card-name-help" className="hint mt-1">
                  30자 이내로 입력해 주세요.
                </p>
                {errors.name ? (
                  <p
                    id="card-name-error"
                    role="alert"
                    className="mt-1 text-sm font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {errors.name}
                  </p>
                ) : null}
              </div>

              <fieldset>
                <legend className="label">분류</legend>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {CATEGORIES.map((item) => (
                    <label
                      key={item}
                      className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${
                        category === item
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950/60 dark:text-indigo-300'
                          : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="category"
                        value={item}
                        checked={category === item}
                        onChange={() => setCategory(item)}
                        className="h-4 w-4 accent-indigo-600"
                      />
                      {CATEGORY_LABELS[item]}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div>
                <label htmlFor="card-rate" className="label">
                  할인율 (%)
                </label>
                <input
                  id="card-rate"
                  ref={rateInputRef}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={MAX_RATE}
                  step={RATE_STEP}
                  defaultValue={initialRate}
                  placeholder="0"
                  aria-invalid={errors.rate ? true : undefined}
                  aria-describedby={errors.rate ? 'card-rate-error' : 'card-rate-help'}
                  className="field-input mt-1"
                />
                <p id="card-rate-help" className="hint mt-1">
                  0~100%, 0.1 단위로 입력합니다. 표시용이며 실제 할인액은 계산하지 않습니다.
                </p>
                {errors.rate ? (
                  <p
                    id="card-rate-error"
                    role="alert"
                    className="mt-1 text-sm font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {errors.rate}
                  </p>
                ) : null}
              </div>

              <div>
                <label htmlFor="card-target" className="label">
                  월 목표 실적 (원)
                </label>
                <div className="mt-1 flex items-end gap-2">
                  <input
                    id="card-target"
                    type="text"
                    inputMode="numeric"
                    value={target}
                    onChange={(event) =>
                      setTarget(event.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 9))
                    }
                    placeholder="0"
                    aria-invalid={errors.target ? true : undefined}
                    aria-describedby={errors.target ? 'card-target-error' : 'card-target-help'}
                    className="field-input text-right text-xl font-bold tabular"
                  />
                  <span className="pb-2 text-lg font-semibold">원</span>
                </div>
                <p id="card-target-help" className="hint mt-1">
                  입력 중: {targetPreview.ok ? formatWon(targetPreview.value) : formatWon(0)}
                </p>
                {errors.target ? (
                  <p
                    id="card-target-error"
                    role="alert"
                    className="mt-1 text-sm font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {errors.target}
                  </p>
                ) : null}
              </div>
            </div>

            <InfoBanner>
              사용금액은 메인 화면이 아닌 <strong>카드 상세 화면</strong>에서 입력합니다.
            </InfoBanner>

            <div className="flex gap-2">
              <Link to={mode === 'edit' ? `/cards/${cardId}` : '/'} className="btn-secondary flex-1">
                취소
              </Link>
              <button type="submit" className="btn-primary flex-1" disabled={saving} aria-busy={saving}>
                {saving ? '저장 중...' : mode === 'create' ? '카드 추가' : '저장'}
              </button>
            </div>

            {mode === 'edit' ? (
              <section aria-labelledby="danger-heading" className="panel border-rose-200 dark:border-rose-900/60">
                <h2 id="danger-heading" className="text-sm font-bold text-rose-600 dark:text-rose-400">
                  카드 삭제
                </h2>
                <p className="hint mt-1">
                  카드를 삭제하면 다음 달부터 집계에서 제외됩니다. 이번 달 기록과 사용 내역은 보존되며 기존 내역은 수정·삭제할 수 있습니다.
                </p>
                <button
                  type="button"
                  className="btn-secondary mt-3 w-full border-rose-300 text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400 dark:hover:bg-rose-950/40"
                  onClick={() => setConfirmArchive(true)}
                >
                  카드 삭제
                </button>
              </section>
            ) : null}
          </form>
        ) : null}
      </main>

      <ConfirmDialog
        open={confirmArchive}
        title="카드를 삭제할까요?"
        description={`${name} 카드를 보관합니다. 다음 달부터 집계에서 제외되며 이번 달과 지난 달 기록, 사용 내역은 그대로 보존됩니다.`}
        confirmLabel="삭제"
        tone="danger"
        busy={archiving}
        onConfirm={() => void handleArchive()}
        onCancel={() => setConfirmArchive(false)}
      />
    </div>
  );
}
