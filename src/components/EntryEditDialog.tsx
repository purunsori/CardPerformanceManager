import { useEffect, useRef, useState } from 'react';
import { toErrorMessage } from '../domain/errors';
import { formatWon, parseMoneyInput } from '../domain/money';
import type { EntryRecord } from '../domain/types';
import { ConfirmDialog } from './ConfirmDialog';
import { Keypad } from './Keypad';
import { Modal } from './Modal';

interface EntryEditDialogProps {
  entry: EntryRecord | null;
  onClose: () => void;
  onSave: (entryId: string, amount: number) => Promise<void>;
}

export function EntryEditDialog({ entry, onClose, onSave }: EntryEditDialogProps) {
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [initialDigits, setInitialDigits] = useState('');
  const savingRef = useRef(false);
  const entryIdRef = useRef<string | null>(null);
  const sessionRef = useRef<string | null>(null);
  const entryId = entry?.id ?? null;
  const entryAmount = entry?.amount;

  useEffect(() => {
    if (!entryId || entryAmount === undefined) {
      sessionRef.current = null;
      entryIdRef.current = null;
      return;
    }
    if (sessionRef.current === entryId || savingRef.current) return;
    sessionRef.current = entryId;
    entryIdRef.current = entryId;
    setDigits(String(entryAmount));
    setInitialDigits(String(entryAmount));
    setError(null);
    setSaving(false);
    savingRef.current = false;
    setConfirmDiscard(false);
  }, [entryId, entryAmount]);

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
    if (savingRef.current || !entryIdRef.current) return;
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSave(entryIdRef.current, parsed.value);
    } catch (saveError) {
      setError(toErrorMessage(saveError));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <>
    <Modal open={entry !== null} title="사용금액 수정" onClose={requestClose} closeOnBackdrop={false}>
      <label htmlFor="edit-entry-amount" className="label">
        사용금액
      </label>
      <div className="mt-1 flex items-end gap-2">
        <input
          id="edit-entry-amount"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={9}
          value={digits}
          onChange={(event) => {
            setError(null);
            setDigits(event.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 9));
          }}
          className="field-input text-right text-2xl font-bold tabular"
          disabled={saving}
        />
        <span className="pb-2 text-lg font-semibold">원</span>
      </div>
      <p className="hint mt-1">{formatWon(digits.length > 0 ? Number(digits) : 0)}</p>
      {error ? (
        <p role="alert" className="mt-1 text-sm font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      ) : null}

      <div className="mt-3">
        <Keypad
          onDigit={(digit) => {
            setError(null);
            setDigits((previous) => `${previous}${digit}`.replace(/^0+(?=\d)/, '').slice(0, 9));
          }}
          onBackspace={() => {
            setError(null);
            setDigits((previous) => previous.slice(0, -1));
          }}
          disabled={saving}
        />
      </div>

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
          {saving ? '저장 중...' : '저장'}
        </button>
      </div>
    </Modal>
    <ConfirmDialog
      open={confirmDiscard}
      title="입력 내용을 버릴까요?"
      description="수정 중인 사용금액이 사라집니다."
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
