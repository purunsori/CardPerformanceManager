import type { Category } from './types';
import { parseCardName } from './money';

export interface CardFormValues {
  name: string;
  rate: number;
  target: number;
  category: Category;
}

export type CardFieldErrors = Partial<Record<'name' | 'rate' | 'target' | 'category', string>>;

export const MAX_CARD_NAME_LENGTH = 30;
export const MAX_RATE = 100;

export function validateCardValues(values: CardFormValues): CardFieldErrors {
  const errors: CardFieldErrors = {};

  const name = parseCardName(values.name);
  if (!name.ok) errors.name = name.error;

  if (!Number.isInteger(values.rate) || values.rate < 0 || values.rate > MAX_RATE) {
    errors.rate = '할인율은 0~100 사이 정수로 입력해 주세요.';
  }

  if (!Number.isSafeInteger(values.target) || values.target <= 0) {
    errors.target = '목표 실적은 1원 이상의 정수로 입력해 주세요.';
  }

  if (values.category !== 'required' && values.category !== 'optional') {
    errors.category = '분류를 선택해 주세요.';
  }

  return errors;
}

export function hasCardErrors(errors: CardFieldErrors): boolean {
  return Object.keys(errors).length > 0;
}
