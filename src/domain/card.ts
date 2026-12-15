import type { Category } from './types';
import { isValidAmount, isValidRate, parseCardName, RATE_VALIDATION_MESSAGE } from './money';

export interface CardFormValues {
  name: string;
  rate: number;
  target: number;
  category: Category;
}

export type CardFieldErrors = Partial<Record<'name' | 'rate' | 'target' | 'category', string>>;

export function validateCardValues(values: CardFormValues): CardFieldErrors {
  const errors: CardFieldErrors = {};

  const name = parseCardName(values.name);
  if (!name.ok) errors.name = name.error;

  if (!isValidRate(values.rate)) {
    errors.rate = RATE_VALIDATION_MESSAGE;
  }

  if (!isValidAmount(values.target)) {
    errors.target = '목표 실적은 1원 이상 999,999,999원 이하의 정수로 입력해 주세요.';
  }

  if (values.category !== 'required' && values.category !== 'optional') {
    errors.category = '분류를 선택해 주세요.';
  }

  return errors;
}
