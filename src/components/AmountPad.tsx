import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { formatNumber, formatWon, MAX_AMOUNT, parseMoneyInput } from '../domain/money';
import { toErrorMessage } from '../domain/errors';
import { Keypad } from './Keypad';

const QUICK_AMOUNTS = [
  { label: '+1만', amount: 10_000 },
  { label: '+3만', amount: 30_000 },
  { label: '+5만', amount: 50_000 },
  { label: '+10만', amount: 100_000 },
];

function normalizeDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  return digits.slice(0, 9);
}

interface AmountPadProps {
  onAdd: (amount: number) => Promise<void>;
  disabled?: boolean;
}

/** 개별 카드 상세 화면에서만 사용하는 사용금액 입력 컴포넌트. */
export function AmountPad({ onAdd, disabled = false }: AmountPadProps) {
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = parseMoneyInput(digits);
  const canSubmit = digits.length > 0 && parsed.ok && !saving && !disabled;

  const changeDigits = (next: string) => {
    setError(null);
    setStatus(null);
    setDigits(normalizeDigits(next));
  };

  const append = (chunk: string) => {
    changeDigits(`${digits}${chunk}`);
  };

  const backspace = () => {
    changeDigits(digits.slice(0, -1));
  };

  const addQuickAmount = (amount: number) => {
    setError(null);
    setStatus(null);
    const base = digits.length > 0 ? Number(digits) : 0;
    const next = base + amount;
    if (!Number.isSafeInteger(next) || next > MAX_AMOUNT) {
      setError(`금액은 ${formatWon(MAX_AMOUNT)} 이하여야 합니다.`);
      return;
    }
    setDigits(String(next));
  };

  const handlePhysicalKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      append(event.key);
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      backspace();
    } else if (event.key === 'Delete') {
      event.preventDefault();
      changeDigits('');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  };

  const submit = async () => {
    if (savingRef.current || disabled) return;
    if (!digits) {
      setError('금액을 입력해 주세요.');
      return;
    }
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      await onAdd(parsed.value);
      setDigits('');
      setStatus(`${formatWon(parsed.value)} 추가 완료`);
      inputRef.current?.focus();
    } catch (submitError) {
      setError(toErrorMessage(submitError));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="amount-heading" className="panel p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="amount-heading" className="text-sm font-bold">
          사용금액 입력
        </h2>
        <span className="hint">카드사 실적 인정금액 기준</span>
      </div>

      <div className="mt-2">
        <div className="flex items-end gap-2">
          <input
            ref={inputRef}
            id="entry-amount"
            type="text"
            inputMode="none"
            readOnly
            onKeyDown={handlePhysicalKey}
            aria-label="사용금액"
            autoComplete="off"
            maxLength={9}
            value={digits ? formatNumber(Number(digits)) : ''}
            placeholder="0"
            aria-describedby={error ? 'entry-amount-error' : undefined}
            aria-invalid={error ? true : undefined}
            className="field-input py-1 text-right text-2xl font-bold tabular"
            disabled={disabled}
          />
          <span className="pb-2 text-lg font-semibold">원</span>
        </div>
        {error ? (
          <p id="entry-amount-error" role="alert" className="mt-1 text-sm font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        ) : null}
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1">
        {QUICK_AMOUNTS.map((quick) => (
          <button
            key={quick.amount}
            type="button"
            className="btn-secondary min-h-11 px-1 text-xs"
            onClick={() => addQuickAmount(quick.amount)}
            disabled={disabled || saving}
            aria-label={`${quick.label}원 더하기`}
          >
            {quick.label}
          </button>
        ))}
      </div>

      <div className="mt-2">
        <Keypad onDigit={append} onBackspace={backspace} disabled={disabled || saving} />
      </div>

      <button type="button" className="btn-primary mt-2 w-full" onClick={() => void submit()} disabled={!canSubmit} aria-busy={saving}>
        {saving ? '저장 중...' : '사용금액 추가'}
      </button>

      {status ? (
        <p role="status" aria-live="polite" className="mt-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
          {status}
        </p>
      ) : null}
    </section>
  );
}
