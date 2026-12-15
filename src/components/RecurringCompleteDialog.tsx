import { useEffect, useId, useRef, useState } from 'react';
import { toErrorMessage } from '../domain/errors';
import { formatWon, parseMoneyInput } from '../domain/money';
import { monthLabel } from '../domain/month';
import type { RecurringItemRecord } from '../domain/types';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

interface RecurringCompleteDialogProps {
  item: RecurringItemRecord | null;
  month: string;
  cardName: string;
  onClose: () => void;
  onConfirm: (itemId: string, amount: number) => Promise<void>;
}

/**
 * 정기 결제 완료 확인 모달.
 * 대상 월·카드·항목·금액을 확인하고, 실제 결제금액이 다르면 수정해 완료 처리한다.
 */
export function RecurringCompleteDialog({
  item,
  month,
  cardName,
  onClose,
  onConfirm,
}: RecurringCompleteDialogProps) {
  const id = useId();
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [initialDigits, setInitialDigits] = useState('');
  const savingRef = useRef(false);
  const itemIdRef = useRef<string | null>(null);
  const sessionRef = useRef<string | null>(null);
  const itemId = item?.id ?? null;
  const plannedAmount = item?.amount;

  useEffect(() => {
    if (!itemId || plannedAmount === undefined) {
      sessionRef.current = null;
      itemIdRef.current = null;
      return;
    }
    const sessionKey = `${itemId}:${month}`;
    if (sessionRef.current === sessionKey || savingRef.current) return;
    sessionRef.current = sessionKey;
    itemIdRef.current = itemId;
    setDigits(String(plannedAmount));
    setInitialDigits(String(plannedAmount));
    setError(null);
    setSaving(false);
    savingRef.current = false;
    setConfirmDiscard(false);
  }, [itemId, plannedAmount, month]);

  const isDirty = digits !== initialDigits;

  const requestClose = () => {
    if (savingRef.current) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const parsed = parseMoneyInput(digits);

  const submit = async () => {
    if (savingRef.current || !itemIdRef.current) return;
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onConfirm(itemIdRef.current, parsed.value);
    } catch (submitError) {
      setError(toErrorMessage(submitError));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <>
    <Modal
      open={item !== null}
      title="정기 결제 완료 처리"
      onClose={requestClose}
      closeOnBackdrop={false}
    >
      {item ? (
        <>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            아래 내용으로 완료 처리하고 해당 카드의 사용 내역에 추가합니다.
          </p>
          <dl className="mt-3 space-y-1.5 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950/60">
            <div className="flex items-start justify-between gap-2">
              <dt className="hint shrink-0">대상 월</dt>
              <dd className="text-right font-semibold">
                {monthLabel(month)} ({month})
              </dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="hint shrink-0">결제 카드</dt>
              <dd className="text-right font-semibold">{cardName}</dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="hint shrink-0">결제 항목</dt>
              <dd className="break-words text-right font-semibold">{item.name}</dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="hint shrink-0">예정 금액</dt>
              <dd className="tabular text-right font-semibold">{formatWon(item.amount)}</dd>
            </div>
          </dl>

          <label htmlFor={`${id}-actual`} className="label mt-3 block">
            실제 결제금액
          </label>
          <div className="mt-1 flex items-end gap-2">
            <input
              id={`${id}-actual`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={9}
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
              className="field-input text-right text-2xl font-bold tabular"
              disabled={saving}
            />
            <span className="pb-2 text-lg font-semibold">원</span>
          </div>
          <p className="hint mt-1">
            실제 결제금액이 예정 금액과 다르면 수정해 주세요. 입력한 금액으로 사용 내역이 생성됩니다.
          </p>
        </>
      ) : null}

      {error ? (
        <p role="alert" className="mt-1 text-sm font-semibold text-rose-600 dark:text-rose-400">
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
          disabled={saving || !parsed.ok}
        >
          {saving ? '처리 중...' : '완료 처리'}
        </button>
      </div>
    </Modal>
    <ConfirmDialog
      open={confirmDiscard}
      title="입력 내용을 버릴까요?"
      description="실제 결제금액 입력 내용이 사라집니다."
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
