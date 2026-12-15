import { useEffect, useId, useRef, useState } from 'react';
import type { RecurringItemInput } from '../db/recurringRepo';
import { toErrorMessage } from '../domain/errors';
import { formatWon, parseMoneyInput } from '../domain/money';
import { parseRecurringItemName, RECURRING_NAME_MAX_LENGTH } from '../domain/recurring';
import type { CardRecord, RecurringItemRecord } from '../domain/types';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

interface RecurringItemDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialItem: RecurringItemRecord | null;
  /** 선택 가능한 활성 카드 */
  activeCards: readonly CardRecord[];
  onClose: () => void;
  onSubmit: (input: RecurringItemInput) => Promise<void>;
}

/** 정기 결제 항목 등록/수정 모달. 항목은 특정 월에 종속되지 않는 공통 데이터다. */
export function RecurringItemDialog({
  open,
  mode,
  initialItem,
  activeCards,
  onClose,
  onSubmit,
}: RecurringItemDialogProps) {
  const id = useId();
  const [cardId, setCardId] = useState('');
  const [name, setName] = useState('');
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [initialValues, setInitialValues] = useState({ cardId: '', name: '', digits: '' });
  const savingRef = useRef(false);
  const sessionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      sessionRef.current = null;
      return;
    }
    const sessionKey = `${mode}:${initialItem?.id ?? 'create'}`;
    if (sessionRef.current === sessionKey || savingRef.current) return;
    sessionRef.current = sessionKey;
    const hasOriginalCard =
      initialItem !== null && activeCards.some((card) => card.id === initialItem.cardId);
    const nextValues = {
      cardId: initialItem
        ? hasOriginalCard
          ? initialItem.cardId
          : ''
        : (activeCards[0]?.id ?? ''),
      name: initialItem?.name ?? '',
      digits: initialItem ? String(initialItem.amount) : '',
    };
    setCardId(nextValues.cardId);
    setName(nextValues.name);
    setDigits(nextValues.digits);
    setInitialValues(nextValues);
    setError(null);
    setSaving(false);
    savingRef.current = false;
    setConfirmDiscard(false);
  }, [open, mode, initialItem, activeCards]);

  const isDirty =
    cardId !== initialValues.cardId || name !== initialValues.name || digits !== initialValues.digits;

  const requestClose = () => {
    if (savingRef.current) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const parsedAmount = parseMoneyInput(digits);
  const originalCardArchived =
    initialItem !== null && !activeCards.some((card) => card.id === initialItem.cardId);

  const submit = async () => {
    if (savingRef.current) return;
    const parsedName = parseRecurringItemName(name);
    if (!cardId) {
      setError('결제 카드를 선택해 주세요.');
      return;
    }
    if (!parsedName.ok) {
      setError(parsedName.error);
      return;
    }
    if (!parsedAmount.ok) {
      setError(parsedAmount.error);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({ cardId, name: parsedName.value, amount: parsedAmount.value });
    } catch (submitError) {
      setError(toErrorMessage(submitError));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const title = mode === 'create' ? '정기 결제 항목 추가' : '정기 결제 항목 수정';

  return (
    <>
    <Modal open={open} title={title} onClose={requestClose} closeOnBackdrop={false}>
      {activeCards.length === 0 ? (
        <p className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
          활성 카드가 없습니다. 카드를 먼저 등록해 주세요.
        </p>
      ) : null}
      {originalCardArchived ? (
        <p className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
          기존에 연결된 카드가 삭제되어 다른 결제 카드를 선택해야 합니다.
        </p>
      ) : null}

      <div className="space-y-3">
        <div>
          <label htmlFor={`${id}-card`} className="label">
            결제 카드
          </label>
          <select
            id={`${id}-card`}
            className="field-input mt-1"
            value={cardId}
            onChange={(event) => {
              setError(null);
              setCardId(event.target.value);
            }}
            disabled={saving}
          >
            <option value="">카드를 선택해 주세요</option>
            {activeCards.map((card) => (
              <option key={card.id} value={card.id}>
                {card.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-name`} className="label">
            결제 항목명
          </label>
          <input
            id={`${id}-name`}
            type="text"
            className="field-input mt-1"
            value={name}
            maxLength={RECURRING_NAME_MAX_LENGTH}
            placeholder="예: 택시비"
            autoComplete="off"
            onChange={(event) => {
              setError(null);
              setName(event.target.value);
            }}
            disabled={saving}
          />
          <p className="hint mt-1">예: KB국민카드 / 택시비 / 80,000원처럼 관리합니다.</p>
        </div>

        <div>
          <label htmlFor={`${id}-amount`} className="label">
            예정 결제금액
          </label>
          <div className="mt-1 flex items-end gap-2">
            <input
              id={`${id}-amount`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={9}
              className="field-input text-right text-xl font-bold tabular"
              value={digits}
              onChange={(event) => {
                setError(null);
                setDigits(
                  event.target.value
                    .replace(/\D/g, '')
                    .replace(/^0+(?=\d)/, '')
                    .slice(0, 9),
                );
              }}
              disabled={saving}
            />
            <span className="pb-2 text-base font-semibold">원</span>
          </div>
          <p className="hint mt-1">
            {digits.length > 0 && parsedAmount.ok
              ? formatWon(parsedAmount.value)
              : '1원 이상 999,999,999원 이하로 입력해 주세요.'}
          </p>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-2 text-sm font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex gap-2">
        <button type="button" className="btn-secondary flex-1" onClick={requestClose} disabled={saving}>
          취소
        </button>
        <button
          type="button"
          className="btn-primary flex-1"
          onClick={() => void submit()}
          disabled={saving}
        >
          {saving ? '저장 중...' : mode === 'create' ? '추가' : '저장'}
        </button>
      </div>
    </Modal>
    <ConfirmDialog
      open={confirmDiscard}
      title="입력 내용을 버릴까요?"
      description="입력 중인 정기 결제 항목 내용이 사라집니다."
      confirmLabel="버리기"
      tone="danger"
      busy={saving}
      onConfirm={() => {
        setConfirmDiscard(false);
        onClose();
      }}
      onCancel={() => setConfirmDiscard(false)}
    />
    </>
  );
}
