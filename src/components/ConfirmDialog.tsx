import type { ReactNode } from 'react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  busy?: boolean;
  confirmDisabled?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '확인',
  cancelLabel = '취소',
  tone = 'default',
  busy = false,
  confirmDisabled = false,
  children,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal open={open} title={title} onClose={busy ? () => undefined : onCancel}>
      <p className="whitespace-pre-line text-sm text-slate-600 dark:text-slate-300">{description}</p>
      {children}
      <div className="mt-5 flex gap-2">
        <button type="button" className="btn-secondary flex-1" onClick={onCancel} disabled={busy}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={`${tone === 'danger' ? 'btn-danger' : 'btn-primary'} flex-1`}
          onClick={onConfirm}
          disabled={busy || confirmDisabled}
        >
          {busy ? '처리 중...' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
