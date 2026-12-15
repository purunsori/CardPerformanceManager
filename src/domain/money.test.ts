import { describe, expect, it } from 'vitest';
import {
  formatNumber,
  formatWon,
  isValidAmount,
  MAX_AMOUNT,
  parseCardName,
  parseMoneyInput,
  parseRateInput,
  safeSum,
} from './money';

describe('formatNumber / formatWon', () => {
  it('천 단위 구분자를 넣는다', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(1000)).toBe('1,000');
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(-1234)).toBe('-1,234');
    expect(formatWon(MAX_AMOUNT)).toBe('999,999,999원');
  });
});

describe('parseMoneyInput', () => {
  it('양의 정수를 파싱한다', () => {
    expect(parseMoneyInput('1234567')).toEqual({ ok: true, value: 1234567 });
    expect(parseMoneyInput(' 1,000 ')).toEqual({ ok: true, value: 1000 });
    expect(parseMoneyInput('000100')).toEqual({ ok: true, value: 100 });
    expect(parseMoneyInput(String(MAX_AMOUNT))).toEqual({ ok: true, value: MAX_AMOUNT });
  });

  it.each(['', '   ', '0', '000', '-100', '1.5', 'abc', '12a', '1e5'])(
    '잘못된 입력을 거부한다: %s',
    (raw) => {
      expect(parseMoneyInput(raw).ok).toBe(false);
    },
  );

  it('안전 정수 범위를 넘는 금액을 거부한다', () => {
    expect(parseMoneyInput('1000000000').ok).toBe(false);
    expect(parseMoneyInput('9999999999').ok).toBe(false);
    expect(parseMoneyInput('99999999999999999999').ok).toBe(false);
  });
});

describe('parseRateInput', () => {
  it.each([
    ['0', 0], ['.5', 0.5], ['1.5', 1.5], [' 15 ', 15],
    ['99.9', 99.9], ['100', 100], ['100.0', 100],
  ])('%s를 할인율 %s로 읽는다', (raw, value) => {
    expect(parseRateInput(raw)).toEqual({ ok: true, value });
  });

  it.each(['', '101', '-1', '1.55', '1.50', '100.1', '1e1', '1 5', 'abc', '1000'])('잘못된 입력을 거부한다: %s', (raw) => {
    expect(parseRateInput(raw).ok).toBe(false);
  });
});

describe('parseCardName', () => {
  it('앞뒤 공백을 정리한다', () => {
    expect(parseCardName('  신한 카드  ')).toEqual({ ok: true, value: '신한 카드' });
  });

  it('빈 이름과 30자 초과를 거부한다', () => {
    expect(parseCardName('   ').ok).toBe(false);
    expect(parseCardName('가'.repeat(31)).ok).toBe(false);
    expect(parseCardName('가'.repeat(30)).ok).toBe(true);
  });
});

describe('safeSum', () => {
  it('합계를 계산한다', () => {
    expect(safeSum([1, 2, 3])).toEqual({ ok: true, value: 6 });
    expect(safeSum([])).toEqual({ ok: true, value: 0 });
  });

  it('정수가 아니면 실패한다', () => {
    expect(safeSum([1, 1.5]).ok).toBe(false);
  });

  it('안전 정수 범위를 넘으면 실패한다', () => {
    expect(safeSum([Number.MAX_SAFE_INTEGER, 1]).ok).toBe(false);
  });
});

describe('isValidAmount', () => {
  it('양의 안전 정수만 허용한다', () => {
    expect(isValidAmount(1)).toBe(true);
    expect(isValidAmount(MAX_AMOUNT)).toBe(true);
    expect(isValidAmount(0)).toBe(false);
    expect(isValidAmount(-1)).toBe(false);
    expect(isValidAmount(1.5)).toBe(false);
    expect(isValidAmount(MAX_AMOUNT + 1)).toBe(false);
    expect(isValidAmount('1000')).toBe(false);
  });
});
