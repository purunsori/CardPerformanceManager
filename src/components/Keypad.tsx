import { BackspaceIcon } from './Icons';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'backspace'] as const;

interface KeypadProps {
  onDigit: (digit: string) => void;
  onBackspace: () => void;
  disabled?: boolean;
}

export function Keypad({ onDigit, onBackspace, disabled = false }: KeypadProps) {
  return (
    <div className="grid grid-cols-3 gap-1" role="group" aria-label="숫자 키패드">
      {KEYS.map((key) =>
        key === 'backspace' ? (
          <button
            key={key}
            type="button"
            aria-label="한 글자 지우기"
            className="btn-secondary min-h-11 text-xl"
            onClick={onBackspace}
            disabled={disabled}
          >
            <BackspaceIcon className="h-6 w-6" />
          </button>
        ) : (
          <button
            key={key}
            type="button"
            className="btn-secondary min-h-11 text-xl font-bold"
            onClick={() => onDigit(key)}
            disabled={disabled}
          >
            {key}
          </button>
        ),
      )}
    </div>
  );
}
