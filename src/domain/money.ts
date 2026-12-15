import { AppError } from './errors';

/** 입력 가능한 금액 상한(원). 합계는 별도로 안전 정수 범위를 검사한다. */
export const MAX_AMOUNT = 999_999_999;
export const MAX_RATE = 100;
export const RATE_STEP = 0.1;
export const RATE_VALIDATION_MESSAGE = '할인율은 0~100% 사이에서 소수점 첫째 자리까지 입력해 주세요.';

export type ParseResult = { ok: true; value: number } | { ok: false; error: string };

/** 1234567 -> '1,234,567' (로케일에 의존하지 않는 고정 형식) */
export function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.trunc(value) : 0;
  const negative = safe < 0;
  const digits = String(Math.abs(safe));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return negative ? `-${grouped}` : grouped;
}

export function formatWon(value: number): string {
  return `${formatNumber(value)}원`;
}

export function parseMoneyInput(raw: string): ParseResult {
  const normalized = raw.trim().replace(/[\s,]/g, '');
  if (normalized.length === 0) return { ok: false, error: '금액을 입력해 주세요.' };
  if (!/^\d+$/.test(normalized)) return { ok: false, error: '숫자만 입력할 수 있습니다.' };

  const digits = normalized.replace(/^0+(?=\d)/, '');
  if (digits.length > 9) {
    return { ok: false, error: `금액은 ${formatNumber(MAX_AMOUNT)}원 이하여야 합니다.` };
  }

  const value = Number(digits);
  if (!Number.isSafeInteger(value)) return { ok: false, error: '금액이 너무 큽니다.' };
  if (value <= 0) return { ok: false, error: '금액은 1원 이상이어야 합니다.' };
  if (value > MAX_AMOUNT) {
    return { ok: false, error: `금액은 ${formatNumber(MAX_AMOUNT)}원 이하여야 합니다.` };
  }

  return { ok: true, value };
}

export function isValidRate(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    value >= 0 &&
    value <= MAX_RATE &&
    value === Math.round(value * 10) / 10
  );
}

export function parseRateInput(raw: string): ParseResult {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, error: '할인율을 입력해 주세요.' };
  const value = Number(text);
  if (!/^(?:\d+(?:\.\d)?|\.\d)$/.test(text) || !isValidRate(value)) {
    return { ok: false, error: RATE_VALIDATION_MESSAGE };
  }
  return { ok: true, value };
}

/** 카드 이름 검증 */
export function parseCardName(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length === 0) return { ok: false, error: '카드 이름을 입력해 주세요.' };
  if (value.length > 30) return { ok: false, error: '카드 이름은 30자 이내로 입력해 주세요.' };
  return { ok: true, value };
}

export interface SumResult {
  ok: boolean;
  value: number;
  error?: string;
}

/** 합계가 안전 정수 범위를 넘지 않는지 확인하며 더한다. */
export function safeSum(values: readonly number[]): SumResult {
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value)) {
      return { ok: false, value: 0, error: '금액은 정수여야 합니다.' };
    }
    total += value;
    if (!Number.isSafeInteger(total)) {
      return { ok: false, value: 0, error: '합계 금액이 너무 큽니다.' };
    }
  }
  return { ok: true, value: total };
}

/** 안전 정수 범위를 벗어나면 AppError를 던진다. */
export function sumAmounts(values: readonly number[]): number {
  const result = safeSum(values);
  if (!result.ok) throw new AppError('AMOUNT_OVERFLOW', result.error ?? '합계 금액이 너무 큽니다.');
  return result.value;
}

export function isValidAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_AMOUNT;
}
